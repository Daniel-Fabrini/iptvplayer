# JavaScript bridge methods are called by name from the WebView.
-keepclassmembers class app.nexus.player.NexusBridge {
    @android.webkit.JavascriptInterface <methods>;
}

# Only these bridge methods are reachable from JavaScript: version, play, setLocale, secureGet/Set/Remove.
-keepattributes JavascriptInterface
