package jp.local.oekaki.kami

import java.io.File
import java.net.URLDecoder
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** にせの Google ドライブを立てて、本当に通信して確かめる */
class DriveTest {
  private val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
  private val pem = Base64.getMimeEncoder().encodeToString(pair.private.encoded)
  private val json = JSONObject().put("type", "service_account").put("client_email", "app@example.iam.gserviceaccount.com")
    .put("private_key", "-----BEGIN PRIVATE KEY-----\n$pem\n-----END PRIVATE KEY-----\n").toString()

  private class F(val id: String, val name: String, val parent: String, val folder: Boolean = false, val thumb: Boolean = true)
  private var files = listOf(
    F("root", "お絵描き練習", "", folder = true), F("sub", "png", "root", folder = true), F("deep", "a/b", "sub", folder = true),
    F("1", "oekaki_2026-12-24_課題_紙1.jpg", "root"), F("2", "ねこ.png", "sub"), F("3", "x.png", "deep", thumb = false), F("9", "ほか.png", "secret"),
  )
  private val log = mutableListOf<String>()
  /** 1回に聞いたフォルダの数 */
  private val parents = mutableListOf<Int>()
  private var evilLink: String? = null
  private var tokens = 0
  /** 次の返事だけ、この番号と中身で断る */
  private val refuse = ArrayDeque<Pair<Int, String>>()
  private var authCode = 200
  private var claim = JSONObject()

  private val server = MockWebServer().apply {
    dispatcher = object : Dispatcher() {
      override fun dispatch(request: RecordedRequest): MockResponse = answer(request)
    }
    start()
  }
  private fun answer(x: RecordedRequest): MockResponse {
    val path = x.path!!
    if (path == "/token") return token(x)
    log += path
    val r = refuse.removeFirstOrNull()
    return when {
      r != null -> reply(r.first, r.second)
      x.getHeader("Authorization") != "Bearer t$tokens" -> reply(401, "")
      path.startsWith("/v3/thumb") -> reply(200, "見本 $path")
      else -> files(x)
    }
  }
  private fun reply(code: Int, text: String) = MockResponse().setResponseCode(code).setBody(text)
  private fun token(x: RecordedRequest): MockResponse {
    val jwt = URLDecoder.decode(x.body.readUtf8().substringAfter("assertion="), "UTF-8").split('.')
    val ok = Signature.getInstance("SHA256withRSA").run {
      initVerify(pair.public); update("${jwt[0]}.${jwt[1]}".toByteArray()); verify(Base64.getUrlDecoder().decode(jwt[2]))
    }
    claim = JSONObject(Base64.getUrlDecoder().decode(jwt[1]).decodeToString())
    tokens++
    return reply(if (ok) authCode else 400, """{"access_token":"t$tokens","expires_in":3600}""")
  }
  private val base = "http://127.0.0.1:${server.port}"
  private val drive = Drive(json, "$base/v3", "$base/token")
  private val tmp = File.createTempFile("drive", ".bin")

  @After fun stop() { server.shutdown(); tmp.delete() }

  private fun of(f: F) = JSONObject().put("id", f.id).put("name", f.name).put("parents", JSONArray().put(f.parent)).put("modifiedTime", "2026-12-24T03:04:05.678Z")
    .put("mimeType", if (f.folder) "application/vnd.google-apps.folder" else "image/png").put("size", "12").put("owners", JSONArray().put(JSONObject().put("emailAddress", "me@example.com")))
    .apply { if (f.thumb && !f.folder) put("thumbnailLink", "$base/v3/thumb/${f.id}=s220") }

  private fun files(x: RecordedRequest): MockResponse {
    evilLink?.let { return reply(200, """{"thumbnailLink":"$it"}""") }
    val url = x.requestUrl!!
    val id = url.encodedPath.removePrefix("/v3/files").trim('/')
    if (id.isNotEmpty()) {
      val f = files.find { it.id == id } ?: return reply(404, "{}")
      return reply(200, if (url.queryParameter("alt") == "media") "中身 $id" else of(f).toString())
    }
    val q = url.queryParameter("q")!!
    parents += Regex("in parents").findAll(q).count()
    val hit = if (q.startsWith("sharedWithMe")) files.filter { it.id == "root" } else {
      val up = Regex("'([^']+)' in parents").findAll(q).map { it.groupValues[1] }.toSet()
      files.filter { it.parent in up }
    }
    // 1ページに2つずつ返す
    val at = url.queryParameter("pageToken")?.toInt() ?: 0
    val r = JSONObject().put("files", JSONArray(hit.drop(at).take(2).map(::of)))
    if (hit.size > at + 2) r.put("nextPageToken", "${at + 2}")
    return reply(200, r.toString())
  }
  private fun rels(a: JSONArray) = (0 until a.length()).map { a.getJSONObject(it).getString("rel") }.sorted()

  @Test fun 共有されたフォルダと中身を読む() {
    val s = drive.shared().getJSONObject(0)
    assertEquals(listOf("root", "お絵描き練習", "me@example.com"), listOf(s["id"], s["name"], s["owner"]))
    val a = drive.list("root")
    assertEquals(listOf("oekaki_2026-12-24_課題_紙1.jpg", "png/a／b/x.png", "png/ねこ.png"), rels(a))
    assertEquals(1798081445678L, a.getJSONObject(0).getLong("time"))
    assertEquals(12L, a.getJSONObject(0).getLong("size"))
    assertEquals("トークンは使い回す", 1, tokens)
    assertEquals("https://www.googleapis.com/auth/drive.readonly", claim["scope"])
    assertEquals("https://oauth2.googleapis.com/token", claim["aud"])
    assertEquals("app@example.iam.gserviceaccount.com", claim["iss"])
  }

  @Test fun たくさんのフォルダは分けて聞く() {
    files = listOf(F("root", "r", "", true)) + (1..95).flatMap { listOf(F("d$it", "絵師$it", "root", true), F("f$it", "$it.png", "d$it")) }
    assertEquals(95, drive.list("root").length())
    assertTrue(parents.max() in 2..40)
  }

  @Test fun 見本と中身() {
    drive.list("root")
    assertTrue(drive.thumb("1", 480, tmp))
    assertEquals("見本 /v3/thumb/1=s480", tmp.readText())
    assertFalse("見本が無い", drive.thumb("3", 480, tmp))
    refuse += 404 to "" // 見本の場所が古くなっていたら、聞き直す
    assertTrue(drive.thumb("2", 1600, tmp))
    assertEquals("見本 /v3/thumb/2=s1600", tmp.readText())
    drive.download("2", tmp)
    assertEquals("中身 2", tmp.readText())
  }

  @Test fun 混んでいたらやり直し_鍵が古ければ取り直す() {
    refuse += 503 to ""
    refuse += 403 to """{"error":{"errors":[{"reason":"userRateLimitExceeded"}]}}"""
    assertEquals(1, drive.shared().length())
    refuse += 401 to ""
    assertEquals(1, drive.shared().length())
    assertEquals(2, tokens)
  }

  private fun fail(run: () -> Unit) = assertThrows(DriveException::class.java) { run() }.message!!

  @Test fun うまくいかないわけを言う() {
    assertTrue(fail { drive.list("nothing") }.contains("共有が外れた"))
    refuse += 403 to """{"error":{"errors":[{"reason":"accessNotConfigured"}]}}"""
    assertTrue(fail { drive.shared() }.contains("有効になっていません"))
    assertTrue(fail { drive.list("a' or 'b") }.contains("番号"))
    assertTrue(fail { drive.download("../x", tmp) }.contains("番号"))
    assertTrue(fail { Drive("{}") }.contains("鍵のファイルではない"))
    assertTrue(fail { Drive("こんにちは") }.contains("鍵のファイルではない"))
    authCode = 400
    assertTrue(fail { Drive(json, "$base/v3", "$base/token").shared() }.contains("鍵が使えません"))
    assertTrue(Drive.reason(java.net.UnknownHostException("x")).contains("電波"))
  }

  @Test fun ほかの場所には鍵を送らない() {
    val other = MockWebServer().apply { start() }
    evilLink = "http://127.0.0.1:${other.port}/x=s220"
    assertFalse(drive.thumb("1", 480, tmp))
    evilLink = "https://googleusercontent.com.example.com/x=s220"
    assertFalse(drive.thumb("1", 480, tmp))
    assertEquals(0, other.requestCount)
    other.shutdown()
  }
}
