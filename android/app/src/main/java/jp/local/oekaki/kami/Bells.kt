package jp.local.oekaki.kami

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray

/** 画面を離れている間、メニューの区切りをお知らせで鳴らす（見えている間は phone.js が音で知らせる） */
object Bells {
  private const val CHANNEL = "bells"
  private const val NOTE_ID = 1
  /** 1つのメニューの項目はこれより少ない */
  private const val MAX = 20

  /** list … phone.js の tellNative が作る [{ at, title, text }] */
  fun arm(c: Context, list: JSONArray) {
    disarm(c)
    val am = c.getSystemService(AlarmManager::class.java)
    for (i in 0 until minOf(list.length(), MAX)) {
      val b = list.getJSONObject(i)
      val at = b.getLong("at")
      if (at <= System.currentTimeMillis()) continue
      val ring = PendingIntent.getBroadcast(
        c, i, intent(c).putExtra("title", b.getString("title")).putExtra("text", b.getString("text")),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
        // 目覚まし時計と同じ扱い。机に置いたまま画面を消していても遅れない
        am.setAlarmClock(AlarmManager.AlarmClockInfo(at, open(c)), ring)
      } else {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, ring)
      }
    }
  }

  fun disarm(c: Context) {
    val am = c.getSystemService(AlarmManager::class.java)
    for (i in 0 until MAX) {
      val p = PendingIntent.getBroadcast(c, i, intent(c), PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE) ?: continue
      am.cancel(p)
      p.cancel()
    }
  }

  /** 出ているお知らせを消す（アプリを開いたとき） */
  fun clear(c: Context) = NotificationManagerCompat.from(c).cancel(NOTE_ID)

  fun show(c: Context, title: String, text: String) {
    if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    val nm = NotificationManagerCompat.from(c)
    nm.createNotificationChannel(
      NotificationChannel(CHANNEL, "練習の区切り", NotificationManager.IMPORTANCE_HIGH).apply { enableVibration(true) },
    )
    nm.notify(
      NOTE_ID,
      NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_bell).setColor(c.getColor(R.color.icon_bg))
        .setContentTitle(title).setContentText(text).setContentIntent(open(c)).setAutoCancel(true)
        .setCategory(NotificationCompat.CATEGORY_ALARM).setPriority(NotificationCompat.PRIORITY_HIGH).build(),
    )
  }

  private fun intent(c: Context) = Intent(c, BellReceiver::class.java)

  /** ホームのアイコンを押したときと同じ：開いていた画面にそのまま戻る */
  private fun open(c: Context): PendingIntent = PendingIntent.getActivity(
    c, 0,
    Intent(c, MainActivity::class.java).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    PendingIntent.FLAG_IMMUTABLE,
  )
}

class BellReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) = Bells.show(c, i.getStringExtra("title").orEmpty(), i.getStringExtra("text").orEmpty())
}
