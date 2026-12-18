package nu.retrospelaren.hemmet;

import android.app.Application;
import android.content.SharedPreferences;
import android.os.Build;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.HttpURLConnection;
import java.net.URL;

/** Om appen kraschar skickas felet till servern (sparas också och skickas nästa gång om nätet inte fanns). */
public class App extends Application {
    @Override public void onCreate() {
        super.onCreate();
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try {
                StringWriter sw = new StringWriter(); e.printStackTrace(new PrintWriter(sw));
                String txt = "Hemmet " + BuildConfigLite.version(this) + " · Android " + Build.VERSION.RELEASE + " · " + Build.MODEL + " · tråd " + t.getName() + "\n" + sw;
                getSharedPreferences("crash", MODE_PRIVATE).edit().putString("last", txt).commit();
                Thread s = new Thread(() -> post(txt)); s.start(); s.join(2500);
            } catch (Throwable ignored) {}
            if (prev != null) prev.uncaughtException(t, e);
        });
        // en krasch som inte hann skickas förra gången
        new Thread(() -> {
            SharedPreferences p = getSharedPreferences("crash", MODE_PRIVATE);
            String last = p.getString("last", null);
            if (last != null && post(last)) p.edit().remove("last").apply();
        }).start();
    }

    static boolean post(String txt) {
        try {
            HttpURLConnection h = (HttpURLConnection) new URL(Hem.BASE + "/api/applog").openConnection();
            h.setConnectTimeout(4000); h.setReadTimeout(4000); h.setDoOutput(true); h.setRequestMethod("POST");
            h.setRequestProperty("Content-Type", "text/plain; charset=utf-8");
            h.getOutputStream().write(txt.getBytes("UTF-8"));
            int c = h.getResponseCode(); h.disconnect(); return c == 200;
        } catch (Throwable e) { return false; }
    }
}
