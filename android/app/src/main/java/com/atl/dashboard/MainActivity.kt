package com.atl.dashboard

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.*
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var updater: Updater
    private val prefs by lazy { getSharedPreferences("app", MODE_PRIVATE) }
    private val server get() = prefs.getString("url", null)
    private var onStartPage = true

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        updater = Updater(this)
        web = WebView(this)
        web.fitsSystemWindows = true
        setContentView(web)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.userAgentString = web.settings.userAgentString.replace("; wv", "") + " ATLApp"
        web.addJavascriptInterface(Bridge(), "App")
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                filePicker?.onReceiveValue(null)
                filePicker = cb
                startActivityForResult(p.createIntent(), 1)
                return true
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val u = r.url
                if (u.scheme == "atlapp") {
                    if (u.host == "updates") updater.show() else confirmServerChange()
                    return true
                }
                if (u.host == Uri.parse(server ?: "").host || u.host == "discord.com") return false
                startActivity(Intent(Intent.ACTION_VIEW, u))
                return true
            }
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? = bundled(r)
            override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
                if (r.isForMainFrame) offline()
            }
            override fun onPageFinished(v: WebView, url: String) {
                if (!onStartPage && url.startsWith("file:")) v.clearHistory()
            }
        }
        showStart()
        refreshName()
    }

    private var filePicker: ValueCallback<Array<Uri>>? = null

    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        filePicker?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data))
        filePicker = null
    }

    override fun onResume() { super.onResume(); updater.resume() }

    // Serves pages and files from inside the APK
    private fun bundled(r: WebResourceRequest): WebResourceResponse? {
        val u = r.url
        if (r.method != "GET") return null
        val path = u.path ?: return null
        if (".." in path) return null
        if (u.host == "cdn.jsdelivr.net" && "bootstrap-icons" in path) {
            val file = if (path.endsWith(".css")) "bootstrap-icons.min.css" else "fonts/" + path.substringAfterLast('/')
            return asset("icons-font/$file")
        }
        val base = Uri.parse(server ?: return null)
        if (u.host != base.host || u.port != base.port) return null
        val basePath = base.path?.trimEnd('/') ?: ""
        val relPath = if (basePath.isNotEmpty() && (path == basePath || path.startsWith("$basePath/"))) {
            path.removePrefix(basePath).ifEmpty { "/" }
        } else {
            path
        }
        if (r.isForMainFrame) {
            val network = listOf("/auth/", "/api/", "/uploads/", "/app/", "/socket.io/").any { relPath.startsWith(it) }
            return if (network || u.getQueryParameter("__web") != null) null else asset("shell.html")
        }
        return asset("web$relPath")
    }

    private fun asset(file: String): WebResourceResponse? = try {
        val ext = file.substringAfterLast('.')
        val mime = when (ext) {
            "js" -> "application/javascript"
            "ejs" -> "text/plain"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        }
        var stream = assets.open(file)
        if (ext == "js") {
            val name = prefs.getString("name", null) ?: getString(R.string.app_name)
            val old = Regex("(?<![.\\w$])(Arise To Light|HyperCity|HYPERCITY|ATL Command)(?![\\w$]|\\.\\w)")
            val text = stream.bufferedReader().readText()
            stream = old.replace(text) { name }.byteInputStream()
        }
        WebResourceResponse(mime, "utf-8", stream).apply {
            responseHeaders = mapOf("Access-Control-Allow-Origin" to "*")
        }
    } catch (e: java.io.IOException) { null }

    private fun showStart(intro: Boolean = true) {
        onStartPage = true
        val name = prefs.getString("name", getString(R.string.app_name))
        web.loadUrl("file:///android_asset/start.html?name=${Uri.encode(name)}&saved=${if (server != null) 1 else 0}&intro=${if (intro) 1 else 0}")
    }

    private fun offline() = android.app.AlertDialog.Builder(this)
        .setMessage("Cannot reach the server.")
        .setPositiveButton("Retry") { _, _ -> web.loadUrl("$server/dashboard") }
        .setNegativeButton("Change server") { _, _ -> confirmServerChange() }
        .show().let {}

    private fun confirmServerChange() = android.app.AlertDialog.Builder(this)
        .setMessage("Disconnect from this server and sign out?")
        .setPositiveButton("Disconnect") { _, _ ->
            prefs.edit().clear().apply()
            CookieManager.getInstance().removeAllCookies(null)
            WebStorage.getInstance().deleteAllData()
            web.clearCache(true)
            showStart(false)
        }
        .setNegativeButton("Cancel", null).show().let {}

    private fun fetchName(base: String): String {
        val c = URL("$base/app/config").openConnection() as HttpURLConnection
        c.connectTimeout = 8000
        c.readTimeout = 8000
        if (c.responseCode !in 200..299) throw IllegalStateException("HTTP ${c.responseCode}")
        val j = JSONObject(c.inputStream.bufferedReader().use { it.readText() })
        require(j.getString("app") == "atl-dashboard")
        return j.getString("serverName")
    }

    private fun refreshName() {
        val base = server ?: return
        thread { runCatching { prefs.edit().putString("name", fetchName(base)).apply() } }
    }

    inner class Bridge {
        // Only the bundled start page may use these
        @JavascriptInterface fun open() = runOnUiThread {
            if (onStartPage) { onStartPage = false; web.loadUrl("$server/dashboard") }
        }
        @JavascriptInterface fun connect(input: String) {
            var base = input.trim().trimEnd('/')
            if (!base.contains("://")) base = "https://$base"
            runOnUiThread {
                if (!onStartPage) return@runOnUiThread
                thread {
                    val name = runCatching { fetchName(base) }.getOrNull()
                    runOnUiThread {
                        if (name == null) web.evaluateJavascript("fail('Could not connect. Check the link.')", null)
                        else {
                            prefs.edit().putString("url", base).putString("name", name).apply()
                            showStart()
                        }
                    }
                }
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (!onStartPage && web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    override fun onPause() { super.onPause(); CookieManager.getInstance().flush() }
}
