package com.atl.dashboard

import android.app.Activity
import android.app.AlertDialog
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.provider.Settings
import org.json.JSONObject
import java.io.File
import java.net.URL
import java.security.MessageDigest
import kotlin.concurrent.thread

/** Update from GitHub Releases: check, permission, download with %, verify, install, delete. */
class Updater(private val a: Activity) {
    private val repo = BuildConfig.REPO
    private var waiting: JSONObject? = null
    private var busy = false

    fun show() {
        thread {
            val r = runCatching { JSONObject(URL("https://api.github.com/repos/$repo/releases/latest").readText()) }.getOrNull()
            a.runOnUiThread {
                if (r == null) { msg("Could not check GitHub. A private repository or no release also causes this."); return@runOnUiThread }
                val latest = r.getString("tag_name").removePrefix("v")
                val newer = code(latest) > code(BuildConfig.VERSION_NAME)
                val d = AlertDialog.Builder(a).setTitle("Updates")
                    .setMessage("Installed: ${BuildConfig.VERSION_NAME}\nLatest: $latest\n\n${r.optString("body")}")
                    .setNeutralButton("Open GitHub") { _, _ -> a.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(r.getString("html_url")))) }
                    .setNegativeButton("Close", null)
                if (newer) d.setPositiveButton("Update") { _, _ -> start(r) }
                d.show()
            }
        }
    }

    private fun code(v: String) = v.split('.').fold(0L) { n, s -> n * 1000 + (s.toLongOrNull() ?: 0) }

    private fun msg(t: String) = AlertDialog.Builder(a).setMessage(t).setPositiveButton("OK", null).show().let {}

    // Permission is checked BEFORE downloading
    private fun start(release: JSONObject) {
        if (!a.packageManager.canRequestPackageInstalls()) {
            waiting = release
            AlertDialog.Builder(a).setMessage("Allow this app to install updates, then come back.")
                .setPositiveButton("Open settings") { _, _ ->
                    a.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${a.packageName}")))
                }.show()
        } else download(release)
    }

    fun resume() {
        val r = waiting ?: return
        if (a.packageManager.canRequestPackageInstalls()) { waiting = null; download(r) }
    }

    private fun download(release: JSONObject) {
        if (busy) return
        val assets = release.getJSONArray("assets")
        val all = (0 until assets.length()).map { assets.getJSONObject(it) }
        val apk = all.firstOrNull { it.getString("name").endsWith(".apk") } ?: return msg("This release has no APK.")
        val sum = all.firstOrNull { it.getString("name").endsWith(".sha256") } ?: return msg("This release has no checksum.")
        busy = true
        val dialog = AlertDialog.Builder(a).setTitle("Downloading").setMessage("0%").setCancelable(false).show()
        thread {
            val file = File(a.cacheDir, "update.apk")
            val error = runCatching {
                val expected = URL(sum.getString("browser_download_url")).readText().trim().split(" ")[0]
                val c = URL(apk.getString("browser_download_url")).openConnection()
                val total = apk.getLong("size")
                val hash = MessageDigest.getInstance("SHA-256")
                var done = 0L
                var shown = -1L
                c.getInputStream().use { input -> file.outputStream().use { out ->
                    val buf = ByteArray(65536)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        hash.update(buf, 0, n)
                        done += n
                        val pc = done * 100 / total
                        if (pc != shown) { shown = pc; a.runOnUiThread { dialog.setMessage("$pc%  (${done / 1024} / ${total / 1024} KB)") } }
                    }
                } }
                check(hash.digest().joinToString("") { "%02x".format(it) }.equals(expected, true)) { "Checksum does not match" }
                install(file)
            }.exceptionOrNull()
            file.delete()   // already copied into the installer
            busy = false
            a.runOnUiThread {
                dialog.dismiss()
                if (error != null) msg("Update failed: ${error.message}")
            }
        }
    }

    // Android itself rejects an APK signed with a different key
    private fun install(file: File) {
        val installer = a.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(a.packageName)
        val id = installer.createSession(params)
        installer.openSession(id).use { s ->
            s.openWrite("app", 0, file.length()).use { out -> file.inputStream().use { it.copyTo(out) }; s.fsync(out) }
            val intent = Intent(a, InstallReceiver::class.java)
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            s.commit(PendingIntent.getBroadcast(a, id, intent, flags).intentSender)
        }
    }
}
