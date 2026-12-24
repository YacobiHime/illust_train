package jp.local.oekaki.kami

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.time.Instant
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONArray
import org.json.JSONObject

/** 画面にそのまま出す、うまくいかなかったわけ */
class DriveException(message: String) : Exception(message)

/**
 * Google ドライブを、サービスアカウント（アプリ用の Google アカウント）として読む。読むだけで、書き込みはしない。
 * 見えるのは、そのアカウントに共有してもらったフォルダだけ。鍵とトークンは画面（JS）に渡さない。
 * json … Google Cloud で作った鍵のファイル。api・auth … 行き先（テストのときだけ変える）
 */
class Drive(json: String, private val api: String = API, private val auth: String = AUTH) {
  /** フォルダを共有してもらうアドレス */
  val email: String
  private val key: PrivateKey
  private var token = ""
  private var until = 0L
  /** 見本の絵の場所（一覧といっしょに届く。数時間で使えなくなる） */
  private val thumbs = ConcurrentHashMap<String, Pair<String, Long>>()

  init {
    try {
      val k = JSONObject(json)
      require(k.getString("type") == "service_account")
      email = k.getString("client_email")
      val pem = k.getString("private_key").replace(Regex("-----[A-Z ]+-----|\\s"), "")
      key = KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(Base64.getDecoder().decode(pem)))
    } catch (_: Exception) {
      throw DriveException("鍵のファイルではないようです。サービスアカウントの「キー」で作った JSON を選んでください")
    }
  }

  // ---------- 通信 ----------
  private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")
  private fun b64(b: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
  private fun open(url: String) = (URL(url).openConnection() as HttpURLConnection).apply {
    connectTimeout = 15000
    readTimeout = 30000
  }
  private fun failText(c: HttpURLConnection) = c.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty()

  @Synchronized private fun token(): String {
    val now = System.currentTimeMillis() / 1000
    if (now < until - 60) return token
    val head = b64("""{"alg":"RS256","typ":"JWT"}""".toByteArray())
    val claim = b64(
      JSONObject().put("iss", email).put("scope", "https://www.googleapis.com/auth/drive.readonly").put("aud", AUTH)
        .put("iat", now).put("exp", now + 3600).toString().toByteArray(),
    )
    val sign = Signature.getInstance("SHA256withRSA").run { initSign(key); update("$head.$claim".toByteArray()); b64(sign()) }
    val c = open(auth)
    c.requestMethod = "POST"
    c.doOutput = true
    c.outputStream.use { it.write("grant_type=${enc("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=$head.$claim.$sign".toByteArray()) }
    if (c.responseCode in 400..499) {
      failText(c)
      throw DriveException("鍵が使えません。Google Cloud で消されたか、スマホの時計がずれています")
    }
    val r = JSONObject(c.inputStream.bufferedReader().use { it.readText() })
    token = r.getString("access_token")
    until = now + r.getLong("expires_in")
    return token
  }

  /** 読む。混んでいるときと、一時的な失敗は、少し待ってやり直す */
  private fun <T> get(url: String, read: (HttpURLConnection) -> T): T {
    var wait = 800L
    for (i in 0..3) {
      val c = open(url)
      c.setRequestProperty("Authorization", "Bearer ${token()}")
      val code = c.responseCode
      if (code == 200) return read(c)
      val text = failText(c)
      if (code == 401) synchronized(this) { until = 0 }
      val busy = code == 401 || code == 429 || code >= 500 || (code == 403 && text.contains("ateLimitExceeded"))
      if (!busy) throw DriveException(
        when {
          code == 403 && (text.contains("accessNotConfigured") || text.contains("SERVICE_DISABLED")) -> "Google Cloud で「Google Drive API」が有効になっていません"
          code == 403 || code == 404 -> "読めません。フォルダの共有が外れたか、消されています"
          else -> "Google ドライブから読めませんでした（$code）"
        },
      )
      if (i < 3) Thread.sleep(wait)
      wait *= 2
    }
    throw DriveException("Google ドライブが混んでいます。少し待ってからやり直してください")
  }
  private fun getJson(url: String) = get(url) { c -> JSONObject(c.inputStream.bufferedReader().use { it.readText() }) }

  /** 条件に合うものを全部（続きのページも） */
  private fun search(q: String, fields: String, each: (JSONObject) -> Unit) {
    var page = ""
    do {
      val r = getJson("$api/files?q=${enc(q)}&pageSize=1000&fields=${enc("nextPageToken,files($fields)")}" + if (page.isEmpty()) "" else "&pageToken=${enc(page)}")
      val a = r.getJSONArray("files")
      for (i in 0 until a.length()) each(a.getJSONObject(i))
      page = r.optString("nextPageToken")
    } while (page.isNotEmpty())
  }

  // ---------- 一覧 ----------
  /** 共有してもらったフォルダ → [{ id, name, owner }]（owner … 持ち主のアドレス） */
  fun shared(): JSONArray {
    val out = JSONArray()
    search("sharedWithMe and mimeType='$FOLDER' and trashed=false", "id,name,owners(emailAddress)") {
      val owner = it.optJSONArray("owners")?.optJSONObject(0)?.optString("emailAddress").orEmpty()
      out.put(JSONObject().put("id", it.getString("id")).put("name", it.getString("name")).put("owner", owner))
    }
    return out
  }

  /** フォルダの中の全部（サブフォルダも）→ [{ id, rel, time, size }]。1つでも読めなければ失敗にする */
  fun list(root: String): JSONArray {
    getJson("$api/files/${checkId(root)}?fields=id") // 共有が外れていると、空の一覧になってしまうので確かめる
    val out = JSONArray()
    val seen = hashSetOf(root)
    var level = mapOf(root to "")
    while (level.isNotEmpty()) {
      val next = LinkedHashMap<String, String>()
      // 1回で、いくつものフォルダの中をまとめて聞く
      for (some in level.keys.chunked(PARENTS)) {
        search("(${some.joinToString(" or ") { "'$it' in parents" }}) and trashed=false", "id,name,mimeType,modifiedTime,size,parents,thumbnailLink") { f ->
          val id = f.getString("id")
          val parents = f.optJSONArray("parents") ?: JSONArray()
          val up = (0 until parents.length()).firstNotNullOfOrNull { level[parents.getString(it)] } ?: return@search
          // 名前に / が入っていても、フォルダの区切りとまちがえないように
          val rel = up + f.getString("name").replace('/', '／')
          if (f.getString("mimeType") == FOLDER) {
            if (seen.add(id)) next[id] = "$rel/"
          } else if (seen.add(id)) {
            out.put(JSONObject().put("id", id).put("rel", rel).put("time", Instant.parse(f.getString("modifiedTime")).toEpochMilli()).put("size", f.optLong("size")))
            f.optString("thumbnailLink").ifEmpty { null }?.let { thumbs[id] = it to System.currentTimeMillis() }
          }
        }
      }
      level = next
    }
    return out
  }

  // ---------- 絵 ----------
  /** ドライブが作った見本の絵（PSD にもある）を、長い辺 px くらいで受け取る。見本が無ければ false */
  fun thumb(id: String, px: Int, to: File): Boolean {
    val old = thumbs[checkId(id)]?.takeIf { System.currentTimeMillis() - it.second < 3600_000 }?.first
    // 古くなった場所なら、1回だけ聞き直す
    if (old != null && save(sized(old, px), to)) return true
    val link = getJson("$api/files/$id?fields=thumbnailLink").optString("thumbnailLink")
    if (link.isEmpty()) return false
    thumbs[id] = link to System.currentTimeMillis()
    return save(sized(link, px), to)
  }
  private fun sized(link: String, px: Int) = link.replace(Regex("=s\\d+$"), "=s$px")
  private fun save(url: String, to: File): Boolean {
    // 鍵の付いた頼みごとは、Google のほかには送らない
    val host = URL(url).host
    if (!(url.startsWith("https://") && HOSTS.any { host == it || host.endsWith(".$it") }) && !url.startsWith(api)) return false
    return try {
      get(url) { c -> c.inputStream.use { a -> to.outputStream().use { a.copyTo(it) } } }
      true
    } catch (_: DriveException) {
      false
    }
  }

  /** ファイルの中身をそのまま受け取る */
  fun download(id: String, to: File) {
    get("$api/files/${checkId(id)}?alt=media") { c -> c.inputStream.use { a -> to.outputStream().use { a.copyTo(it) } } }
  }

  companion object {
    private const val API = "https://www.googleapis.com/drive/v3"
    private const val AUTH = "https://oauth2.googleapis.com/token"
    private const val FOLDER = "application/vnd.google-apps.folder"
    private const val PARENTS = 40
    private val HOSTS = listOf("googleusercontent.com", "googleapis.com", "google.com")
    private val ID = Regex("[A-Za-z0-9_-]{1,100}")

    fun checkId(id: String): String {
      if (!ID.matches(id)) throw DriveException("ファイルの番号が正しくありません")
      return id
    }
    /** 通信の失敗も、画面に出す言葉に直す */
    fun reason(e: Exception): String = when (e) {
      is DriveException -> e.message!!
      is IOException -> "通信できませんでした。電波を確かめてください"
      else -> e.message ?: e.javaClass.simpleName
    }
  }
}
