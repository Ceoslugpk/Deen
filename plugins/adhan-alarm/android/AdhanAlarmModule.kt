package com.deen.adhanalarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONArray
import org.json.JSONObject

/**
 * Hands prayer times to the operating system as exact alarms.
 *
 * The recordings live on the device now rather than being compiled into the
 * app, and a notification can only play a sound that was compiled in - so the
 * adhan has to be played by the app when the alarm goes off, not by the
 * notification. This is the only reason this module exists.
 */
class AdhanAlarmModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "DeenAdhanAlarm"
        const val PREFS = "deen_adhan_alarms"
        const val KEY_SCHEDULE = "schedule"
        const val KEY_NEXT_INDEX = "next_index"
        const val ACTION_PLAY = "com.deen.adhanalarm.PLAY"
        const val EXTRA_FILE = "file"
        const val EXTRA_TITLE = "title"
        const val EXTRA_PRAYER = "prayer"

        /* What was meant to fire, and what did.
           The pending list is the plan written when the schedule was handed
           over; the fired list is what the alarm receiver actually saw go off.
           Comparing them on the next launch is the only way to notice that a
           prayer never happened, because the manufacturer's power manager
           reports nothing to anyone. */
        const val KEY_PENDING = "pending"
        const val KEY_FIRED = "fired"

        /**
         * Set when something has happened that makes the saved schedule wrong
         * in a way this receiver cannot repair by itself.
         *
         * A reboot needs only re-arming: the moments in the schedule are still
         * the right moments. A timezone change or a corrected clock does not -
         * the schedule holds absolute instants that were computed for the old
         * clock, so re-arming them re-arms the wrong times. Only the app can
         * recompute those, from the prayer calculation it owns, so the reason
         * is written down and read on the next launch.
         */
        const val KEY_RECOMPUTE = "recompute_reason"

        /** One alarm per prayer, so each has a stable id to cancel by. */
        fun requestCodeFor(prayer: String): Int = 9000 + (prayer.hashCode() and 0x00FFFF)

        /**
         * Storage the boot receiver can actually read.
         *
         * Ordinary storage is encrypted with the user's credentials, so it
         * cannot be opened until the phone has been unlocked once after a
         * restart. A receiver for LOCKED_BOOT_COMPLETED runs before that
         * unlock, which is the whole point of it - and it would find nothing
         * to re-arm from, leaving Fajr silent after an overnight reboot.
         * Device-protected storage is readable from boot, so the schedule
         * lives there.
         *
         * Below Android 7 there is no such thing; ordinary storage is correct
         * there and is also the only option.
         */
        fun storage(context: Context): android.content.SharedPreferences {
            val direct = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                context.createDeviceProtectedStorageContext()
            } else {
                context
            }
            return direct.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        }
    }

    override fun getName(): String = "DeenAdhanAlarm"

    private val prefs
        get() = storage(reactContext)

    private val alarmManager: AlarmManager?
        get() = reactContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager

    /**
     * @param scheduleJson a JSON array of
     *   { "at": <epoch millis>, "prayer": "Fajr", "file": "/abs/path.mp3", "title": "Fajr" }
     */
    @ReactMethod
    fun schedule(scheduleJson: String, promise: Promise) {
        try {
            val items = JSONArray(scheduleJson)
            val manager = alarmManager
            if (manager == null) {
                promise.resolve(false)
                return
            }

            // Any alarm from a previous schedule is dropped first, so a prayer
            // that has been switched off does not keep sounding.
            cancelInternal(manager)
            /* The plan is kept as {at, prayer} only - the file path is no use
               to the check and the list has to survive a reboot that drops the
               schedule.
               Kept in full, not trimmed. The check compares this list against
               the firings to decide whether an adhan went missing, so trimming
               it does not save space - it hides the older half of the plan
               from the check, and a prayer that never sounded in that half
               then looks fine. The plan itself is already bounded by the
               horizon it was built for. */
            val pending = JSONArray()
            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                pending.put(JSONObject().put("prayer", item.optString("prayer")).put("at", item.optLong("at")))
            }

            prefs.edit()
                .putString(KEY_SCHEDULE, scheduleJson)
                .putInt(KEY_NEXT_INDEX, items.length())
                .putString(KEY_PENDING, pending.toString())
                .apply()
            /* KEY_FIRED is deliberately NOT cleared here. The schedule is
               rewritten every time the app opens, and wiping the fired list
               each time would erase the only evidence that yesterday's Fajr
               sounded - after which a genuinely missed prayer would look fine,
               and a fresh one would look missed. The list trims itself to the
               newest sixteen in recordFired(). */

            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                val at = item.optLong("at", 0L)
                val prayer = item.optString("prayer", "prayer")
                val file = item.optString("file", "")
                val title = item.optString("title", "Prayer")
                if (at <= 0L || file.isBlank()) continue
                setExact(manager, at, prayer, file, title)
            }
            promise.resolve(true)
        } catch (error: Exception) {
            Log.e(TAG, "schedule failed", error)
            promise.reject("E_ADHAN_ALARM", error.message, error)
        }
    }

    @ReactMethod
    fun cancel(promise: Promise) {
        try {
            val manager = alarmManager
            if (manager != null) cancelInternal(manager)
            prefs.edit().remove(KEY_SCHEDULE).apply()
            promise.resolve(true)
        } catch (error: Exception) {
            Log.e(TAG, "cancel failed", error)
            promise.reject("E_ADHAN_ALARM", error.message, error)
        }
    }

    /**
     * Whether the system will actually let us use exact alarms.
     *
     * Android 12+ grants this by default but the user can withdraw it, and
     * some manufacturers refuse it. When it is missing the alarm may be late
     * or dropped, and the caller is told so it can keep the notification
     * sounding instead - a late adhan is better than a silent one.
     */
    @ReactMethod
    fun canScheduleExact(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
                promise.resolve(true)
                return
            }
            val manager = alarmManager
            promise.resolve(manager?.canScheduleExactAlarms() == true)
        } catch (error: Exception) {
            promise.resolve(false)
        }
    }

    private fun setExact(
        manager: AlarmManager,
        at: Long,
        prayer: String,
        file: String,
        title: String,
    ) {
        val intent = Intent(ACTION_PLAY).apply {
            setClass(reactContext, AdhanAlarmReceiver::class.java)
            putExtra(EXTRA_FILE, file)
            putExtra(EXTRA_TITLE, title)
            putExtra(EXTRA_PRAYER, prayer)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        val pending = PendingIntent.getBroadcast(
            reactContext,
            requestCodeFor(prayer),
            intent,
            flags,
        )
        // setAlarmClock is the most reliable of the four: the system treats it
        // as an alarm the user set, will not defer it indefinitely, and shows
        // the alarm icon in the status bar.
        val info = AlarmManager.AlarmClockInfo(at, pending)
        manager.setAlarmClock(info, pending)
    }

    private fun cancelInternal(manager: AlarmManager) {
        val saved = prefs.getString(KEY_SCHEDULE, null) ?: return
        val items = JSONArray(saved)
        for (i in 0 until items.length()) {
            val prayer = items.optJSONObject(i)?.optString("prayer") ?: continue
            val flags = PendingIntent.FLAG_NO_CREATE or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
            val pending = PendingIntent.getBroadcast(
                reactContext,
                requestCodeFor(prayer),
                Intent(ACTION_PLAY).setClass(reactContext, AdhanAlarmReceiver::class.java),
                flags,
            )
            if (pending != null) {
                manager.cancel(pending)
                pending.cancel()
            }
        }
    }

    /**
     * What was meant to fire and what did, for the check on the next launch.
     *
     * Answers a JSON object { pending: [{prayer, at}], fired: [{prayer, at}] }.
     * Both are empty when nothing has been scheduled or the alarm module has
     * never run - which is the honest answer, not an error.
     */
    @ReactMethod
    fun evidence(promise: Promise) {
        try {
            val pending = prefs.getString(KEY_PENDING, null)
            val fired = prefs.getString(KEY_FIRED, null)
            /* Cleared as it is read: the app is being told, and will recompute
               as soon as it can. Leaving it set would ask again every launch. */
            val recompute = prefs.getString(KEY_RECOMPUTE, null)
            if (recompute != null) prefs.edit().remove(KEY_RECOMPUTE).apply()
            promise.resolve(
                JSONObject()
                    .put("pending", if (pending.isNullOrBlank()) JSONArray() else JSONArray(pending))
                    .put("fired", if (fired.isNullOrBlank()) JSONArray() else JSONArray(fired))
                    .put("recompute", recompute ?: "")
                    .toString(),
            )
        } catch (error: Throwable) {
            promise.reject("evidence_failed", error)
        }
    }
}
