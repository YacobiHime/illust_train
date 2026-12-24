package jp.local.oekaki.kami

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.security.DigestInputStream
import java.security.KeyStore
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONArray
import org.json.JSONObject

/** 受け取れたのに、絵として開けなかった */
private class BadImage : Exception()

/**
 * 絵のスマホの中の置き場所：自分で選んで足した模写の絵と、ドライブから読んだもの（鍵（暗号化）・一覧・絵の写し）。
 * どれもギャラリーに出ない、自動バックアップにも入らない場所に置く。
 */
class DriveStore(private val c: Context) {
  private val dir = File(c.noBackupFilesDir, "drive").apply { mkdirs() }
  private val keyFile = AtomicFile(File(dir, "key"))
  /** 模写の絵の写し（電波が無くても使う。どれを残すかは画面側が決める） */
  private val kept = File(dir, "copy").apply { mkdirs() }
  /** ファイル選びで足した模写の絵の写し（つなぐのをやめても残す） */
  private val mine = File(c.noBackupFilesDir, "mine").apply { mkdirs() }
  /** 作品の見本と、開いた絵（足りなくなったら Android が消してよい） */
  private val seen = File(c.cacheDir, "drive").apply { mkdirs() }
  private var drive: Drive? = null
  private val locks = ConcurrentHashMap<String, Any>()

  // ---------- 鍵 ----------
  /** 暗号の鍵は Android の金庫（Keystore）の中に作る。取り出せないので、ファイルだけ写しても読めない */
  private fun secret(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(
        KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build(),
      )
      generateKey()
    }
  }

  /** 新しい鍵を確かめてから覚える → 共有してもらうアドレス */
  @Synchronized fun connect(json: String): String {
    val d = Drive(json)
    d.shared() // 使える鍵か、通信して確かめる
    val x = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, secret()) }
    write(keyFile, x.iv + x.doFinal(json.toByteArray()))
    drive = d
    return d.email
  }

  @Synchronized private fun orNull(): Drive? {
    drive?.let { return it }
    val b = try { keyFile.readFully() } catch (_: FileNotFoundException) { return null }
    drive = try {
      val x = Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, secret(), GCMParameterSpec(128, b, 0, IV)) }
      Drive(x.doFinal(b, IV, b.size - IV).decodeToString())
    } catch (_: Exception) {
      null // 端末を移したあとなど。鍵を選び直してもらう
    }
    return drive
  }
  private fun drive() = orNull() ?: throw DriveException("先に、鍵のファイルを選んでください")
  /** フォルダを共有してもらうアドレス（まだつないでいなければ ''） */
  fun email() = orNull()?.email.orEmpty()

  /** 鍵・一覧・絵の写しを全部消す */
  @Synchronized fun forget() {
    drive = null
    dir.deleteRecursively()
    seen.deleteRecursively()
    KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(ALIAS)
    kept.mkdirs()
    seen.mkdirs()
  }

  // ---------- 一覧 ----------
  fun shared(): JSONArray = drive().shared()
  private fun listFile(root: String) = AtomicFile(File(dir, "list-${Drive.checkId(root)}.json"))
  /** ドライブから読み直す。失敗したときは、前の一覧を残す */
  fun readList(root: String): JSONObject {
    val r = JSONObject().put("at", System.currentTimeMillis()).put("files", drive().list(root))
    write(listFile(root), r.toString().toByteArray())
    return r
  }
  /** 前に読んだ一覧（まだなら files が空で、at が 0） */
  fun oldList(root: String): JSONObject = try {
    JSONObject(listFile(root).readFully().decodeToString())
  } catch (_: Exception) {
    JSONObject().put("at", 0).put("files", JSONArray())
  }

  // ---------- 絵 ----------
  private fun ids(dir: File) = JSONArray(dir.list().orEmpty().filter { it.endsWith(JPG) }.map { it.removeSuffix(JPG) }.sorted())
  fun keptIds() = ids(kept)
  fun mineIds() = ids(mine)
  /**
   * ファイル選びで選んだ絵を、縮めて写す → 絵の id（開けない絵なら ''）。
   * id は中身から作るので、同じ絵を選び直しても増えず、模写した記録も続く
   */
  fun addMine(uri: Uri): String {
    val raw = File.createTempFile("pick", ".raw", seen)
    try {
      val sum = MessageDigest.getInstance("SHA-256")
      DigestInputStream(c.contentResolver.openInputStream(uri) ?: throw IOException("開けません"), sum).use { a -> raw.outputStream().use { a.copyTo(it) } }
      val id = "my-" + sum.digest().take(16).joinToString("") { "%02x".format(it) }
      make(File(mine, id + JPG)) { save(raw, BIG, it) }
      return id
    } catch (_: BadImage) {
      return ""
    } finally {
      raw.delete()
    }
  }
  fun dropMine(id: String) {
    File(mine, Drive.checkId(id) + JPG).delete()
    File(seen, "s-$id$JPG").delete()
  }
  fun drop(id: String) { File(kept, Drive.checkId(id) + JPG).delete() }
  /** 模写の絵を、縮めてスマホに置く → 置けたか（開けない絵・消された絵なら false。通信の失敗は例外） */
  fun keep(id: String): Boolean = try {
    make(File(kept, Drive.checkId(id) + JPG)) { bigTo(id, it) }
    true
  } catch (_: DriveException) {
    false
  }

  /**
   * 画面の <img> に渡す絵。"mine/…" 自分で足した模写の絵（"mine-small/…" はその見本）、"copy/…" 置いてあるドライブの模写の絵、"small/…" 見本、"big/…" 開いたときの絵。無ければ null。
   * うしろに /thumb … このスマホでは開けない形式（PSD）。ドライブの見本だけを使い、元のファイルは受け取らない
   */
  fun image(path: String): File? {
    val p = path.split('/')
    if (p.size !in 2..3) return null
    val (kind, id) = p
    val only = p.getOrNull(2) == "thumb"
    val name = Drive.checkId(id) + JPG
    return when (kind) {
      "mine" -> File(mine, name).takeIf { it.exists() }
      "mine-small" -> File(mine, name).takeIf { it.exists() }?.let { from -> make(File(seen, "s-$name")) { save(from, SMALL, it) } }
      "copy" -> File(kept, name).takeIf { it.exists() }
      "small" -> make(File(seen, "s-$name")) { if (!drive().thumb(id, SMALL, it)) { needOpen(only); shrink(id, SMALL, it) } }
      "big" -> File(kept, name).takeIf { it.exists() } ?: make(File(seen, "b-$name")) { if (only) needOpen(!drive().thumb(id, BIG, it)) else bigTo(id, it) }
      else -> null
    }?.also { it.setLastModified(System.currentTimeMillis()) }
  }

  private fun needOpen(no: Boolean) { if (no) throw DriveException("ドライブに見本の絵がありません") }
  private fun bigTo(id: String, to: File) {
    // 元の絵から縮める。スマホで開けなければ、ドライブの見本を使う
    try { shrink(id, BIG, to) } catch (_: BadImage) {
      if (!drive().thumb(id, BIG, to)) throw DriveException("この絵は開けませんでした")
    }
  }
  private fun shrink(id: String, px: Int, to: File) {
    val raw = File(to.path + ".raw")
    try {
      drive().download(id, raw)
      save(raw, px, to)
    } finally {
      raw.delete()
    }
  }
  /** 絵のファイルを縮めて JPG にする */
  private fun save(from: File, px: Int, to: File) = try {
    val bmp = try { decode(from, px) } catch (_: IOException) { throw BadImage() }
    if (!to.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 88, it) }) throw IOException("絵を書けませんでした")
    bmp.recycle()
  } catch (_: OutOfMemoryError) {
    throw BadImage()
  }
  /** 長い辺が px 以下になるように開く。透明なところは白にする */
  private fun decode(f: File, px: Int): Bitmap {
    val b = if (Build.VERSION.SDK_INT >= 28) {
      ImageDecoder.decodeBitmap(ImageDecoder.createSource(f)) { d, info, _ ->
        d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val k = px.toFloat() / maxOf(info.size.width, info.size.height)
        if (k < 1) d.setTargetSize(maxOf(1, (info.size.width * k).toInt()), maxOf(1, (info.size.height * k).toInt()))
      }
    } else {
      val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(f.path, o)
      o.inJustDecodeBounds = false
      while (maxOf(o.outWidth, o.outHeight) / (o.inSampleSize.coerceAtLeast(1) * 2) >= px) o.inSampleSize = o.inSampleSize.coerceAtLeast(1) * 2
      BitmapFactory.decodeFile(f.path, o) ?: throw IOException("開けない絵です")
    }
    return Bitmap.createBitmap(b.width, b.height, Bitmap.Config.ARGB_8888).also {
      Canvas(it).apply { drawColor(Color.WHITE); drawBitmap(b, 0f, 0f, null) }
      b.recycle()
    }
  }

  /** まだ無ければ作る。途中で止まった書きかけが残らないよう、できてから名前を付ける */
  private fun make(f: File, write: (File) -> Unit): File = synchronized(locks.getOrPut(f.path) { Any() }) {
    if (!f.exists()) {
      val part = File(f.path + ".part")
      try {
        write(part)
        if (!part.renameTo(f)) throw IOException("絵を置けませんでした")
      } finally {
        part.delete()
      }
    }
    f
  }

  /** 見本がたまりすぎたら、長く見ていないものから消す */
  fun trim() {
    var left = SEEN_MAX
    seen.listFiles().orEmpty().sortedByDescending { it.lastModified() }.forEach { left -= it.length(); if (left < 0) it.delete() }
    listOf(kept, mine).flatMap { it.listFiles().orEmpty().toList() }.filter { !it.name.endsWith(JPG) }.forEach { it.delete() }
  }

  /** { online, metered }（metered … モバイル通信など、使いすぎに気をつけるとき） */
  fun net(): JSONObject {
    val cm = c.getSystemService(ConnectivityManager::class.java)
    val on = cm.getNetworkCapabilities(cm.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    return JSONObject().put("online", on).put("metered", cm.isActiveNetworkMetered)
  }

  private fun write(f: AtomicFile, b: ByteArray) {
    val out = f.startWrite()
    try { out.write(b); f.finishWrite(out) } catch (e: Exception) { f.failWrite(out); throw e }
  }

  private companion object {
    const val ALIAS = "drive"
    const val CIPHER = "AES/GCM/NoPadding"
    const val IV = 12
    const val JPG = ".jpg"
    const val SMALL = 480
    const val BIG = 1600
    const val SEEN_MAX = 150L * 1024 * 1024
  }
}
