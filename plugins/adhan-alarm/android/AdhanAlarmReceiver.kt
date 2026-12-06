package com.deen.adhanalarm

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log

/**
 * Wakes the app when a prayer time arrives, and puts the alarms back after a
 * reboot.
 *
 * Alarms do not survive a restart, so without the boot branch the adhan would
 * stop sounding the first time the phone was turned off - which for many
 * people is every night.
 */
class AdhanAlarmReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "DeenAdhanAlarm"
    }

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            AdhanAlarmModule.ACTION_PLAY -> {
                val file = intent.getStringExtra(AdhanAlarmModule.EXTRA_FILE)
                val title = intent.getStringExtra(AdhanAlarmModule.EXTRA_TITLE)
                    ?: context.getString(android.R.string.unknownName)
                val prayer = intent.getStringExtra(AdhanAlarmModule.EXTRA_PRAYER) ?: "prayer"
                if (file.isNullOrBlank()) return

                /* Written before the service starts, because the service can be
                   killed while it is playing. This line is the only proof the
                   alarm ever reached us: nothing above the platform reports a
                   manufacturer's kill, so a prayer with no entry here is the
                   one signal that it did not happen. */
                recordFired(context, prayer)

                val service = Intent(context, AdhanAlarmService::class.java).apply {
                    putExtra(AdhanAlarmModule.EXTRA_FILE, file)
                    putExtra(AdhanAlarmModule.EXTRA_TITLE, title)
                    putExtra(AdhanAlarmModule.EXTRA_PRAYER, prayer)
                }
                // A background service cannot be started on Android 8+, and the
                // app is almost certainly in the background at dawn.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(service)
                } else {
                    context.startService(service)
                }
            }

            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            "android.intent.action.QUICKBOOT_POWERON" -> reschedule(context)

            /* The phone restarted and the alarm clock system already fired,
               but the user has not unlocked it yet - so this runs before any
               credential-protected storage can be opened. Without it, a reboot
               at 02:00 and a Fajr at 05:20 leaves nothing armed, because the
               re-arm on ordinary boot only happens at the unlock. The schedule
               is kept in device-protected storage so it can be read here. */
            Intent.ACTION_LOCKED_BOOT_COMPLETED -> reschedule(context)

            /* The user changed the clock's timezone - flying, or moving - or
               the clock itself was set by hand or corrected by the network.
               Re-arming is NOT enough here, and is actively misleading: the
               schedule holds absolute instants computed for the old clock, so
               laying them down again lays down the same wrong times (a Dubai
               05:20 Fajr still sounding at Tokyo 10:20). Correcting them needs
               the prayer calculation, which lives in the app, so the reason is
               written down and the app recomputes on its next launch. */
            Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_TIME_CHANGED -> markForRecompute(context)

            /* The user has just turned "Alarms & reminders" back on.
               Revoking it deletes every exact alarm we set and stops the app,
               so the schedule was silently empty from that moment until the
               app was next opened - and an adhan that never happens cannot be
               told apart from a manufacturer killing the app. The system sends
               this only when the permission is granted, never when it is
               taken away, which makes this the one reliable moment to put the
               alarms back. */
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED ->
                reschedule(context)
        }
    }

    /**
     * Records that the saved schedule no longer matches the clock.
     *
     * Written to the same boot-readable storage the schedule lives in, so it
     * survives whatever happens next and is seen by the next launch.
     */
    private fun markForRecompute(context: Context) {
        try {
            AdhanAlarmModule.storage(context).edit()
                .putString(AdhanAlarmModule.KEY_RECOMPUTE, "clock-changed")
                .apply()
        } catch (error: Exception) {
            Log.e(TAG, "could not mark for recompute", error)
        }
    }

    /**
     * Re-arms every alarm in the saved schedule, dropping any already past.
     *
     * Called for every event that can invalidate the schedule: a restart (both
     * kinds), an app update, the exact-alarm access being granted back, and a
     * change to the clock or its timezone. All of them leave the same thing
     * behind - a list of alarms that no longer means what it meant - so all of
     * them are answered the same way.
     */
    private fun reschedule(context: Context) {
        try {
            val prefs = AdhanAlarmModule.storage(context)
            val saved = prefs.getString(AdhanAlarmModule.KEY_SCHEDULE, null) ?: return
            val items = org.json.JSONArray(saved)
            val manager = context.getSystemService(Context.ALARM_SERVICE) as? android.app.AlarmManager
                ?: return
            /* setAlarmClock throws SecurityException without the special
               access, and this receiver also serves the moment the access is
               handed back. Android's own guidance is to confirm it is still
               held before re-arming rather than trust the broadcast: the user
               may already have taken it away again. Ask for inexact alarms
               instead of exact would put every adhan at an unknown minute, so
               when the access is gone there is nothing worth arming here - the
               next boot or the next time the app opens tries again. */
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                !manager.canScheduleExactAlarms()
            ) {
                return
            }
            val now = System.currentTimeMillis()

            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                val at = item.optLong("at", 0L)
                val prayer = item.optString("prayer", "prayer")
                val file = item.optString("file", "")
                val title = item.optString("title", "Prayer")
                if (at <= 0L || file.isBlank()) continue

                val pending = android.app.PendingIntent.getBroadcast(
                    context,
                    AdhanAlarmModule.requestCodeFor(prayer),
                    Intent(AdhanAlarmModule.ACTION_PLAY)
                        .setClass(context, AdhanAlarmReceiver::class.java)
                        .putExtra(AdhanAlarmModule.EXTRA_FILE, file)
                        .putExtra(AdhanAlarmModule.EXTRA_TITLE, title)
                        .putExtra(AdhanAlarmModule.EXTRA_PRAYER, prayer),
                    android.app.PendingIntent.FLAG_UPDATE_CURRENT or
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
                            android.app.PendingIntent.FLAG_IMMUTABLE else 0,
                )
                // A time that passed while the phone was off is skipped: an
                // adhan for a prayer that is already over is not a reminder,
                // it is a noise.
                if (at > now) manager.setAlarmClock(android.app.AlarmManager.AlarmClockInfo(at, pending), pending)
            }
        } catch (error: Exception) {
            Log.e(TAG, "reschedule failed", error)
        }
    }

    /** Appends the prayer to the fired list, keeping the newest entries only. */
    private fun recordFired(context: Context, prayer: String) {
        try {
            val prefs = AdhanAlarmModule.storage(context)
            val existing = prefs.getString(AdhanAlarmModule.KEY_FIRED, null)
            val list = if (existing.isNullOrBlank()) org.json.JSONArray() else org.json.JSONArray(existing)
            list.put(org.json.JSONObject().put("prayer", prayer).put("at", System.currentTimeMillis()))
            /* A day of prayers is five, so sixteen is a few days of proof and
               keeps the file small. This list is only ever the firings - the
               plan it is compared against is kept in full. */
            while (list.length() > 16) list.remove(0)
            prefs.edit().putString(AdhanAlarmModule.KEY_FIRED, list.toString()).apply()
        } catch (_: Throwable) {
            /* Recording a firing must never stop the adhan from playing. */
        }
    }
}
