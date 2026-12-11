package ru.azmz.logistics.driver.app

import android.app.Application
import android.os.Build
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject

/**
 * Ловушка крашей для пилота (v0.2.1): полный стек-трейс записывается в файл
 * и отправляется на демо-сервер (POST /api/driver/v1/crash), поэтому причина
 * падения видна разработчику без adb/logcat — пользователь при первом старте
 * APK в поле не подключён к компьютеру.
 *
 * Отправка — best effort: нет сети (кабина/шоссе) — отчёт остаётся в
 * filesDir/crash-report.txt и досылается при следующем запуске [resendPending].
 * После отчёта отдаём управление стандартному обработчику — система штатно
 * закрывает процесс и показывает диалог «Приложение остановлено».
 */
object CrashTrap {

    private const val ENDPOINT =
        "https://preview-chat-4f5cd358-4b1b-4e7a-a3bd-5f6d18b2cb9a.space-z.ai/api/driver/v1/crash"
    private const val FILE_NAME = "crash-report.txt"
    private const val POST_TIMEOUT_MS = 3000
    private const val POST_WAIT_MS = 2500L

    fun install(app: Application) {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            runCatching { report(app, thread, throwable) }
            previous?.uncaughtException(thread, throwable)
                ?: Runtime.getRuntime().exit(2)
        }
    }

    /** Досылка отчёта прошлого запуска (вызывается из Application.onCreate). */
    fun resendPending(app: Application) {
        val pending = File(app.filesDir, FILE_NAME)
        if (!pending.exists()) return
        val text = runCatching { pending.readText() }.getOrNull() ?: return
        Thread {
            if (post(text)) runCatching {
                pending.renameTo(File(app.filesDir, "crash-report.sent.txt"))
            }
        }.start()
    }

    private fun report(app: Application, thread: Thread, throwable: Throwable) {
        val versionName = runCatching {
            app.packageManager.getPackageInfo(app.packageName, 0).versionName
        }.getOrNull() ?: "?"

        val trace = buildString {
            appendLine("=== AZMZ CRASH ===")
            appendLine("time: ${System.currentTimeMillis()}")
            appendLine("app: ${app.packageName} v$versionName")
            appendLine("device: ${Build.MANUFACTURER} ${Build.MODEL}, " +
                "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
            appendLine("thread: ${thread.name}")
            appendLine(throwable.stackTraceToString())
            var cause: Throwable? = throwable.cause
            while (cause != null) {
                appendLine()
                appendLine("Caused by: ${cause.javaClass.name}: ${cause.message}")
                appendLine(cause.stackTraceToString())
                cause = cause.cause
            }
        }

        // 1) файл — внутренняя память приложения (без разрешений)
        runCatching { File(app.filesDir, FILE_NAME).writeText(trace) }
        // 2) копия на внешнюю память приложения (частично читается файл-менеджером)
        runCatching {
            app.getExternalFilesDir(null)?.let { File(it, FILE_NAME).writeText(trace) }
        }
        // 3) сервер: сеть в главном потоке запрещена — фоновый поток с таймаутом
        val sender = Thread { runCatching { post(trace) } }
        sender.start()
        sender.join(POST_WAIT_MS)
    }

    private fun post(trace: String): Boolean = runCatching {
        val conn = URL(ENDPOINT).openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.connectTimeout = POST_TIMEOUT_MS
        conn.readTimeout = POST_TIMEOUT_MS
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
        val body = JSONObject()
            .put("app", "ru.azmz.logistics.driver")
            .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("os", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
            .put("stack", trace)
        conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        val ok = conn.responseCode in 200..299
        conn.disconnect()
        ok
    }.getOrDefault(false)
}
