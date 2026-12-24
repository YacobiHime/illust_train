package jp.local.oekaki.kami

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.AtomicFile
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import java.io.File
import java.io.FileNotFoundException
import org.json.JSONArray
import org.json.JSONObject

/**
 * 画面（src/phone.html）を出す入れ物。画面だけではできないことを受け持つ：
 * 書類スキャン、Drive アプリへの受け渡し、記録の保存、離れている間のお知らせ。
 * やり取りの形は src/phone-backend.js と合わせる。Drive には書き込まない。
 */
class MainActivity : ComponentActivity() {
  private lateinit var web: WebView
  /** 画面への返事の口（画面を読み込み直すと、新しいものになる） */
  private var page: JavaScriptReplyProxy? = null
  private var insets = JSONObject()
  private var bells = JSONArray()
  private var visible = false

  private val scans by lazy { File(filesDir, "scans").apply { mkdirs() } }
  private val outbox by lazy { File(filesDir, "outbox").apply { mkdirs() } }
  private val state by lazy { AtomicFile(File(filesDir, "state.json")) }

  private var scanReply: ((JSONObject) -> Unit)? = null
  private var notifyReply: ((JSONObject) -> Unit)? = null

  private val askNotify = registerForActivityResult(RequestPermission()) { ok ->
    notifyReply?.invoke(JSONObject().put("ok", ok))
    notifyReply = null
  }

  // スキャンの画面を出している間にこのアプリが止められても、開き直したときにここへ結果が届く
  private val scanDone = registerForActivityResult(StartIntentSenderForResult()) { r ->
    val files = JSONArray()
    r.data?.let { GmsDocumentScanningResult.fromActivityResultIntent(it) }?.pages?.forEachIndexed { i, p ->
      // もらった画像は一時的なものなので、すぐアプリの中に写す
      val f = File(scans, "%d_%02d.jpg".format(System.currentTimeMillis(), i))
      contentResolver.openInputStream(p.imageUri)?.use { a -> f.outputStream().use { a.copyTo(it) } }
      files.put(f.name)
    }
    scanReply?.invoke(JSONObject().put("files", files))
    scanReply = null
  }

  private fun scan(done: (JSONObject) -> Unit) {
    val opt = GmsDocumentScannerOptions.Builder()
      .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
      .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
      .setGalleryImportAllowed(true).build()
    GmsDocumentScanning.getClient(opt).getStartScanIntent(this)
      .addOnSuccessListener {
        scanReply = done
        scanDone.launch(IntentSenderRequest.Builder(it).build())
      }
      .addOnFailureListener { done(error(it)) }
  }

  /** 画面から来た名前を、scans の中のファイルに直す（フォルダの指定は受け付けない） */
  private fun scanFile(name: String) = File(scans, File(name).name)

  /** 名前を付けた写しを作って、Drive アプリの保存画面に渡す */
  private fun sendToDrive(list: JSONArray): JSONObject {
    val dir = File(outbox, System.currentTimeMillis().toString()).apply { mkdirs() }
    val uris = ArrayList<Uri>()
    for (i in 0 until list.length()) {
      val x = list.getJSONObject(i)
      val named = File(dir, File(x.getString("name")).name)
      scanFile(x.getString("file")).copyTo(named, true)
      uris.add(FileProvider.getUriForFile(this, "$packageName.files", named))
    }
    val one = uris.size == 1
    val send = Intent(if (one) Intent.ACTION_SEND else Intent.ACTION_SEND_MULTIPLE).setType("image/jpeg")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    if (one) send.putExtra(Intent.EXTRA_STREAM, uris[0]) else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
    val title = list.getJSONObject(0).getString("name")
    if (one) send.putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TITLE, title)
    send.clipData = ClipData.newRawUri(null, uris[0]).apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
    return try {
      startActivity(Intent(send).setPackage(DRIVE))
      JSONObject().put("drive", true)
    } catch (_: ActivityNotFoundException) {
      startActivity(Intent.createChooser(send, null))
      JSONObject().put("drive", false)
    }
  }

  private fun handle(q: JSONObject, done: (JSONObject) -> Unit) {
    val ok = JSONObject()
    when (q.getString("cmd")) {
      "ready" -> { done(ok); tell("insets", insets) }
      "load_state" -> done(ok.put("text", try { state.readFully().decodeToString() } catch (_: FileNotFoundException) { "" }))
      "save_state" -> {
        val out = state.startWrite()
        try {
          out.write(q.getString("text").toByteArray())
          state.finishWrite(out)
        } catch (e: Exception) {
          state.failWrite(out)
          throw e
        }
        done(ok)
      }
      "scan" -> scan(done)
      "scans" -> done(ok.put("files", JSONArray(scans.list().orEmpty().sorted())))
      "delete_scans" -> {
        val a = q.getJSONArray("files")
        for (i in 0 until a.length()) scanFile(a.getString(i)).delete()
        done(ok)
      }
      "send_to_drive" -> done(sendToDrive(q.getJSONArray("list")))
      "copy_text" -> {
        getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("紙の名前", q.getString("text")))
        done(ok)
      }
      "open_drive" -> {
        startActivity(packageManager.getLaunchIntentForPackage(DRIVE) ?: throw Exception("Drive アプリが見つかりません"))
        done(ok)
      }
      "open_url" -> {
        val url = Uri.parse(q.getString("url"))
        require(url.scheme == "https") { "開けない場所です" }
        startActivity(Intent(Intent.ACTION_VIEW, url))
        done(ok)
      }
      "keep_awake" -> {
        if (q.getBoolean("on")) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        done(ok)
      }
      "bells" -> {
        bells = q.getJSONArray("list")
        if (!visible) Bells.arm(this, bells)
        done(ok)
      }
      "ask_notify" ->
        if (Build.VERSION.SDK_INT < 33) done(ok.put("ok", NotificationManagerCompat.from(this).areNotificationsEnabled()))
        else { notifyReply = done; askNotify.launch(Manifest.permission.POST_NOTIFICATIONS) }
      "buzz" -> {
        getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 180, 120, 180), -1))
        done(ok)
      }
      "leave" -> { moveTaskToBack(true); done(ok) }
      else -> throw Exception("知らない頼みごとです")
    }
  }

  private fun error(e: Exception) = JSONObject().put("error", e.message ?: e.javaClass.simpleName)
  private fun tell(event: String, data: JSONObject = JSONObject()) {
    page?.postMessage(JSONObject(data.toString()).put("event", event).toString())
  }

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(b: Bundle?) {
    super.onCreate(b)
    // 上は明るい紙の色、下は暗いタブの色（phone.css）に合わせる
    enableEdgeToEdge(SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      setContentView(TextView(this).apply { setPadding(60, 200, 60, 60); text = "「Android System WebView」を Google Play で更新してから、開き直してください。" })
      return
    }
    // Drive アプリに渡した写しは、送り終わるのを待って1週間残す
    outbox.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 7L * 24 * 3600 * 1000 }?.forEach { it.deleteRecursively() }

    val loader = WebViewAssetLoader.Builder()
      .addPathHandler("/scans/", WebViewAssetLoader.InternalStoragePathHandler(this, scans))
      .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
      .build()
    web = WebView(this)
    web.setBackgroundColor(getColor(R.color.bg))
    web.settings.javaScriptEnabled = true
    web.settings.mediaPlaybackRequiresUserGesture = false
    web.webViewClient = object : WebViewClientCompat() {
      override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest) = loader.shouldInterceptRequest(r.url)
      /** 中のページ以外は開かない */
      override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = r.url.host != HOST
      override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean {
        recreate() // 画面だけ作り直す（練習の続きは記録から戻る）
        return true
      }
    }
    // 頼みごとは、中のページからだけ受け取る
    WebViewCompat.addWebMessageListener(web, "Native", setOf("https://$HOST")) { _, m, _, _, reply ->
      page = reply
      val q = JSONObject(m.data ?: "{}")
      val done = { r: JSONObject -> reply.postMessage(r.put("id", q.optInt("id")).toString()) }
      try { handle(q, done) } catch (e: Exception) { done(error(e)) }
    }
    ViewCompat.setOnApplyWindowInsetsListener(web) { _, w ->
      val i = w.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val d = resources.displayMetrics.density
      insets = JSONObject().put("top", i.top / d).put("bottom", i.bottom / d).put("left", i.left / d).put("right", i.right / d)
      tell("insets", insets)
      WindowInsetsCompat.CONSUMED
    }
    onBackPressedDispatcher.addCallback(this) { tell("back") }
    setContentView(web)
    web.loadUrl("https://$HOST/app/phone.html")
  }

  override fun onStart() {
    super.onStart()
    visible = true
    Bells.disarm(this)
    Bells.clear(this)
    if (::web.isInitialized) web.onResume()
  }

  override fun onStop() {
    super.onStop()
    visible = false
    Bells.arm(this, bells)
    if (::web.isInitialized) web.onPause()
  }

  override fun onDestroy() {
    super.onDestroy()
    if (!::web.isInitialized) return
    (web.parent as? ViewGroup)?.removeView(web)
    web.destroy()
  }

  private companion object {
    const val HOST = "appassets.androidplatform.net"
    const val DRIVE = "com.google.android.apps.docs"
  }
}
