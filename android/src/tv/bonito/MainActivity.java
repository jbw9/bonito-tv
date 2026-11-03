package tv.bonito;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

// The launcher (app/) as a full-screen web page, with a small bridge so it can list
// and open the TV's apps and change the volume, as it does through Tizen on Samsung.
public class MainActivity extends Activity {
    static final String URL = "https://jbw9.github.io/bonito-tv/app/?android";
    WebView web;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        // Honour the page's width=1920 viewport and zoom out to fit, as the TV's browser does.
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        String url = getIntent().getStringExtra("url");
        if (url == null) url = URL;
        web.setWebViewClient(new Pages(url));
        web.setWebChromeClient(new Chrome());
        web.addJavascriptInterface(new Bridge(this), "AndroidTV");
        setContentView(web);
        // Without focus the first D-pad press goes nowhere.
        web.requestFocus();
        web.loadUrl(url);
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    // Back and the media keys go to the page, which decides what they do (Back on its
    // home screen calls AndroidTV.exit()). If the launcher isn't loaded, Back leaves.
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        String k = null;
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_BACK: k = "back"; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: k = "toggle"; break;
            case KeyEvent.KEYCODE_MEDIA_NEXT: k = "next"; break;
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS: k = "prev"; break;
        }
        if (k == null) return super.dispatchKeyEvent(e);
        boolean back = k.equals("back");
        if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0)
            web.evaluateJavascript("window.tvKey ? (tvKey('" + k + "'), 1) : 0", v -> {
                if (back && "0".equals(v)) finish();
            });
        return true;
    }
}

// Top level, not nested: see Chrome.java.
class Pages extends WebViewClient {
    final String home;

    Pages(String url) {
        Uri u = Uri.parse(url);
        home = u.getScheme() + "://" + u.getAuthority() + "/";
    }

    // Every page shown here gets window.AndroidTV, so a link off the launcher's own site
    // goes nowhere rather than handing another site the TV's apps.
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, String url) {
        return !url.startsWith(home);
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
        return r.isForMainFrame() && shouldOverrideUrlLoading(view, r.getUrl().toString());
    }

    // Main frame only. No network yet (say the TV has just woken up): wait, then retry,
    // instead of leaving the WebView's error page up for good.
    @Override
    public void onReceivedError(WebView view, int code, String description, String url) {
        view.loadDataWithBaseURL(null, "<body style=\"margin:0;height:100vh;display:grid;place-items:center;"
            + "background:black;color:gray;font:32px sans-serif\">Waiting for the internet\u2026</body>",
            "text/html", "utf-8", null);
        view.postDelayed(() -> view.loadUrl(url), 5000);
    }
}
