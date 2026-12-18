package com.srf.v4

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Bundle
import android.util.Size
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Cangkang native untuk SRF V4.
 * - Halaman (HTML/JS) dimuat dari assets/www lewat WebViewAssetLoader, jadi jalan offline.
 * - Kamera + deteksi barcode memakai CameraX + ML Kit (native), hasilnya dikirim ke JS.
 * - Preview kamera diletakkan DI BELAKANG WebView (transparan) pada posisi elemen #reader,
 *   sehingga tombol dan kotak status di halaman tetap tampil di atas kamera.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        private const val HOST = "appassets.androidplatform.net"
        private const val START_URL = "https://$HOST/assets/www/index.html"
    }

    private lateinit var root: FrameLayout
    private lateinit var webView: WebView
    private lateinit var previewView: PreviewView

    private val executor: ExecutorService = Executors.newSingleThreadExecutor()
    private var provider: ProcessCameraProvider? = null
    private var camera: Camera? = null
    private var scanning = false
    private var pendingId: String? = null
    private var rect = floatArrayOf(0f, 0f, 0f, 0f)
    private var lastValue = ""
    private var lastAt = 0L

    private val scanner: BarcodeScanner by lazy {
        BarcodeScanning.getClient(
            BarcodeScannerOptions.Builder()
                .setBarcodeFormats(
                    Barcode.FORMAT_CODE_128,
                    Barcode.FORMAT_CODE_39,
                    Barcode.FORMAT_CODE_93,
                    Barcode.FORMAT_EAN_13,
                    Barcode.FORMAT_EAN_8,
                    Barcode.FORMAT_UPC_A,
                    Barcode.FORMAT_UPC_E,
                    Barcode.FORMAT_ITF,
                    Barcode.FORMAT_CODABAR,
                    Barcode.FORMAT_QR_CODE,
                    Barcode.FORMAT_DATA_MATRIX,
                    Barcode.FORMAT_PDF417
                )
                .build()
        )
    }

    private val permLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val id = pendingId ?: return@registerForActivityResult
            if (granted) {
                bindCamera(id)
            } else {
                pendingId = null
                resolve(id, false, "Izin kamera ditolak")
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor("#0E192B")) }
        previewView = PreviewView(this).apply {
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
            visibility = View.GONE
        }
        webView = WebView(this).apply { setBackgroundColor(Color.TRANSPARENT) }

        root.addView(previewView, FrameLayout.LayoutParams(1, 1))
        root.addView(
            webView,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        )
        setContentView(root)

        setupWebView()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        if (savedInstanceState == null) webView.loadUrl(START_URL) else webView.restoreState(savedInstanceState)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val loader = WebViewAssetLoader.Builder()
            .setDomain(HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            cacheMode = WebSettings.LOAD_DEFAULT
            setSupportZoom(false)
            builtInZoomControls = false
            textZoom = 100
        }
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.addJavascriptInterface(Bridge(), "SRFNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val uri = request?.url ?: return null
                return loader.shouldInterceptRequest(uri)
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                if (uri.host == HOST) return false
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                } catch (_: Exception) {
                }
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                stopCamera() // pindah halaman = kamera mati
            }
        }
    }

    // ---------------------------------------------------------------- jembatan JS

    inner class Bridge {
        @JavascriptInterface
        fun startScan(l: Double, t: Double, w: Double, h: Double, id: String) {
            runOnUiThread { startScanUi(l.toFloat(), t.toFloat(), w.toFloat(), h.toFloat(), id) }
        }

        @JavascriptInterface
        fun moveScan(l: Double, t: Double, w: Double, h: Double) {
            runOnUiThread {
                rect = floatArrayOf(l.toFloat(), t.toFloat(), w.toFloat(), h.toFloat())
                applyRect()
            }
        }

        @JavascriptInterface
        fun stopScan() {
            runOnUiThread { stopCamera() }
        }

        @JavascriptInterface
        fun setTorch(on: Boolean) {
            runOnUiThread {
                try {
                    camera?.cameraControl?.enableTorch(on)
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun hasTorch(): Boolean = camera?.cameraInfo?.hasFlashUnit() == true
    }

    // ---------------------------------------------------------------- kamera

    private fun startScanUi(l: Float, t: Float, w: Float, h: Float, id: String) {
        rect = floatArrayOf(l, t, w, h)
        applyRect()
        val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED
        if (granted) {
            bindCamera(id)
        } else {
            pendingId = id
            permLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    private fun applyRect() {
        val d = resources.displayMetrics.density
        val lp = FrameLayout.LayoutParams(
            (rect[2] * d).toInt().coerceAtLeast(1),
            (rect[3] * d).toInt().coerceAtLeast(1)
        )
        lp.leftMargin = (rect[0] * d).toInt()
        lp.topMargin = (rect[1] * d).toInt()
        previewView.layoutParams = lp
    }

    private fun bindCamera(id: String) {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            try {
                val p = future.get()
                provider = p
                val preview = Preview.Builder().build().also {
                    it.setSurfaceProvider(previewView.surfaceProvider)
                }
                val analysis = ImageAnalysis.Builder()
                    .setTargetResolution(Size(1280, 720))
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                analysis.setAnalyzer(executor) { proxy -> analyze(proxy) }

                p.unbindAll()
                camera = p.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
                previewView.visibility = View.VISIBLE
                scanning = true
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                pendingId = null
                resolve(id, true, "")
            } catch (e: Exception) {
                resolve(id, false, e.message ?: "Kamera gagal dibuka")
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun stopCamera() {
        scanning = false
        try {
            camera?.cameraControl?.enableTorch(false)
        } catch (_: Exception) {
        }
        provider?.unbindAll()
        camera = null
        previewView.visibility = View.GONE
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    @OptIn(ExperimentalGetImage::class)
    private fun analyze(proxy: ImageProxy) {
        val media = proxy.image
        if (media == null || !scanning) {
            proxy.close()
            return
        }
        val image = InputImage.fromMediaImage(media, proxy.imageInfo.rotationDegrees)
        scanner.process(image)
            .addOnSuccessListener { list ->
                val value = list.firstOrNull { !it.rawValue.isNullOrEmpty() }?.rawValue
                if (value != null) sendResult(value)
            }
            .addOnCompleteListener { proxy.close() }
    }

    private fun sendResult(value: String) {
        val now = System.currentTimeMillis()
        if (value == lastValue && now - lastAt < 800) return
        lastValue = value
        lastAt = now
        js("window.__srfNative&&window.__srfNative.onScan(${JSONObject.quote(value)})")
    }

    private fun resolve(id: String, ok: Boolean, msg: String) {
        js("window.__srfNative&&window.__srfNative.done(${JSONObject.quote(id)},$ok,${JSONObject.quote(msg)})")
    }

    private fun js(code: String) {
        webView.post { webView.evaluateJavascript(code, null) }
    }

    override fun onDestroy() {
        stopCamera()
        executor.shutdown()
        try {
            scanner.close()
        } catch (_: Exception) {
        }
        webView.destroy()
        super.onDestroy()
    }
}
