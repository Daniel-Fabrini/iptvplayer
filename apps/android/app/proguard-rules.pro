# JavaScript bridge methods are called by name from the WebView.
-keepclassmembers class app.nexus.player.NexusBridge {
    @android.webkit.JavascriptInterface <methods>;
}

# Only @JavascriptInterface methods are reachable from JavaScript (version, play, setLocale, secure*, saveDocument, Matchday).
-keepattributes JavascriptInterface
