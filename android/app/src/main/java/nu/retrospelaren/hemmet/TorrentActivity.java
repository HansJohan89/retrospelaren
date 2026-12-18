package nu.retrospelaren.hemmet;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;

/** Tryck på en magnetlänk eller .torrent-fil i telefonen: fråga först, och skicka sedan till datorn hemma (qBittorrent). */
public class TorrentActivity extends Activity {
    String magnet; byte[] torrent; String name = "";
    TextView title, sub, status, ok, cancel;
    LinearLayout folders; String folder = "";
    final Handler h = new Handler(Looper.getMainLooper());

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        Intent in = getIntent();
        try { read(in); } catch (Throwable e) { Hem.report(e); }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0x99000000);
        root.setOnClickListener(v -> finish());
        LinearLayout card = new LinearLayout(this); card.setOrientation(LinearLayout.VERTICAL); card.setClickable(true);
        GradientDrawable cb = new GradientDrawable(); cb.setColor(getColor(R.color.w_bg)); cb.setCornerRadius(dp(28)); card.setBackground(cb);
        card.setPadding(dp(24), dp(22), dp(24), dp(18));
        card.setLayoutParams(new FrameLayout.LayoutParams(dp(330), FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        title = tv("Ladda ner på datorn?", 20, getColor(R.color.w_text), true); card.addView(title);
        sub = tv(name.isEmpty() ? (magnet != null ? "Magnetlänk" : "Torrentfil") : name, 15, getColor(R.color.w_text), false);
        sub.setPadding(0, dp(10), 0, 0); sub.setMaxLines(4); card.addView(sub);
        // mappen på NAS:en (Film / Serier); serier gissas från namnet, annars den man valde förra gången
        folders = new LinearLayout(this); folders.setPadding(0, dp(14), 0, 0); card.addView(folders);
        folder = looksLikeSeries(name) ? "Serier" : Hem.prefs(this).getString("torrentFolder", "Film");
        showFolders(new String[]{"Film", "Serier"});
        status = tv("Kollar om datorn är på…", 13, getColor(R.color.w_sub), false); status.setPadding(0, dp(10), 0, dp(16)); card.addView(status);

        LinearLayout row = new LinearLayout(this); row.setGravity(Gravity.END);
        cancel = btn("Avbryt", false); cancel.setOnClickListener(v -> finish()); row.addView(cancel);
        ok = btn("Ladda ner", true); ok.setOnClickListener(v -> send()); row.addView(ok);
        card.addView(row);
        root.addView(card);
        setContentView(root);

        if (magnet == null && torrent == null) { title.setText("Ingen torrent"); sub.setText("Länken kunde inte läsas."); status.setText(""); ok.setEnabled(false); ok.setAlpha(.4f); return; }
        if (key().isEmpty()) { needPair(); return; }
        // delad till appen (Dela → Hemmet): skickas direkt, mappen väljs av sig själv
        if (Intent.ACTION_SEND.equals(in.getAction())) { title.setText("Skickar till datorn…"); send(); return; }
        new Thread(this::check).start();
    }

    String key() { return Hem.prefs(this).getString("phoneKey", ""); }

    /** Läs länken eller filen som öppnades (eller delades) till appen. */
    void read(Intent in) throws Exception {
        String pend = in.getStringExtra("pendTorrent");
        if (pend != null) { torrent = Base64.decode(pend, Base64.NO_WRAP); name = benName(torrent); return; }
        Uri u = in.getData();
        if (Intent.ACTION_SEND.equals(in.getAction())) {
            String t = in.getStringExtra(Intent.EXTRA_TEXT);
            if (t != null && t.contains("magnet:?")) { magnet = t.substring(t.indexOf("magnet:?")).split("\\s")[0]; }
            else u = in.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        if (magnet == null && u != null) {
            if ("magnet".equals(u.getScheme())) magnet = u.toString();
            else {
                try (InputStream is = getContentResolver().openInputStream(u)) {
                    ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] buf = new byte[16384]; int n;
                    while ((n = is.read(buf)) > 0 && o.size() < 12_000_000) o.write(buf, 0, n);
                    torrent = o.toByteArray();
                }
                if (torrent.length == 0 || torrent[0] != 'd') torrent = null;
            }
        }
        if (magnet != null) {
            for (String part : magnet.substring(magnet.indexOf('?') + 1).split("&"))
                if (part.startsWith("dn=")) name = URLDecoder.decode(part.substring(3), "UTF-8");
        } else if (torrent != null) {
            name = benName(torrent);
        }
    }

    /** Namnet i torrentfilen ("4:name" följt av längd:text). */
    static String benName(byte[] t) {
        String s = new String(t, StandardCharsets.ISO_8859_1);
        int i = s.indexOf("4:name");
        if (i < 0) return "";
        int c = s.indexOf(':', i + 6);
        try {
            int len = Integer.parseInt(s.substring(i + 6, c));
            return new String(t, c + 1, Math.min(len, t.length - c - 1), StandardCharsets.UTF_8);
        } catch (Exception e) { return ""; }
    }

    static boolean looksLikeSeries(String n) {
        return n != null && n.matches("(?is).*(\\bS\\d{1,2}\\s?E\\d{1,3}\\b|\\bS\\d{1,2}\\b|season|säsong|\\b\\d{1,2}x\\d{2}\\b|complete.series).*");
    }

    void showFolders(String[] names) {
        folders.removeAllViews();
        boolean found = false; for (String n : names) if (n.equals(folder)) found = true;
        if (!found && names.length > 0) folder = names[0];
        for (String n : names) {
            boolean on = n.equals(folder);
            TextView c = tv(n, 15, getColor(on ? R.color.w_on_text : R.color.w_text), true);
            c.setGravity(Gravity.CENTER); c.setPadding(dp(18), 0, dp(18), 0);
            GradientDrawable d = new GradientDrawable(); d.setCornerRadius(dp(20)); d.setColor(getColor(on ? R.color.w_on_bg : R.color.w_cell)); c.setBackground(d);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(42), 1); lp.rightMargin = dp(8); c.setLayoutParams(lp);
            c.setOnClickListener(v -> { folder = n; showFolders(names); });
            folders.addView(c);
        }
    }

    void check() {
        try {
            JSONObject j = new JSONObject(req("GET", "/api/torrent/status", null));
            boolean on = j.optBoolean("pc_online");
            org.json.JSONArray fs = j.optJSONArray("folders");
            if (fs != null && fs.length() > 0) {
                String[] names = new String[fs.length()]; for (int i = 0; i < names.length; i++) names[i] = fs.optString(i);
                h.post(() -> showFolders(names));
            }
            h.post(() -> status.setText(on ? "Datorn är på och tar emot." : "Datorn verkar vara avstängd. Nedladdningen startar när den slås på."));
        } catch (Exception e) {
            h.post(() -> status.setText(e.getMessage() != null && e.getMessage().contains("403") ? "Telefonen behöver kopplas ihop igen." : "Kunde inte nå servern just nu."));
            if (String.valueOf(e.getMessage()).contains("403")) h.post(this::needPair);
        }
    }

    void needPair() {
        title.setText("Koppla ihop telefonen");
        status.setText("Första gången: tryck på Koppla ihop. Webbläsaren öppnas (du behöver vara inloggad i hemmet) och skickar dig tillbaka hit.");
        ok.setText("Koppla ihop");
        ok.setOnClickListener(v -> {
            Hem.prefs(this).edit().putString("pendMagnet", magnet == null ? "" : magnet)
                    .putString("pendTorrent", torrent == null ? "" : Base64.encodeToString(torrent, Base64.NO_WRAP)).apply();
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(Hem.BASE + "/api/phone-pair")));
            finish();
        });
    }

    void send() {
        ok.setEnabled(false); ok.setAlpha(.5f); status.setText("Skickar…");
        new Thread(() -> {
            try {
                JSONObject b = new JSONObject().put("name", name).put("folder", folder);
                Hem.prefs(this).edit().putString("torrentFolder", folder).apply();
                if (magnet != null) b.put("magnet", magnet); else b.put("torrent", Base64.encodeToString(torrent, Base64.NO_WRAP));
                JSONObject r = new JSONObject(req("POST", "/api/torrent", b.toString()));
                boolean on = r.optBoolean("pc_online");
                h.post(() -> { title.setText("Skickat ✓"); status.setText((on ? "Datorn börjar ladda ner till " : "Datorn är avstängd. Nedladdningen till ") + folder + (on ? " inom några sekunder." : " startar när den slås på.")); });
                h.postDelayed(this::finish, 2200);
            } catch (Exception e) {
                h.post(() -> { status.setText("Det gick inte: " + e.getMessage()); ok.setEnabled(true); ok.setAlpha(1f); ok.setText("Försök igen"); });
            }
        }).start();
    }

    String req(String method, String path, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(Hem.BASE + path).openConnection();
        c.setConnectTimeout(8000); c.setReadTimeout(20000); c.setRequestMethod(method);
        c.setRequestProperty("X-Hemmet-Key", key());
        if (body != null) {
            c.setDoOutput(true); c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
        }
        int code = c.getResponseCode();
        InputStream is = code < 400 ? c.getInputStream() : c.getErrorStream();
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        if (is != null) { byte[] buf = new byte[8192]; int n; while ((n = is.read(buf)) > 0) o.write(buf, 0, n); is.close(); }
        c.disconnect();
        String s = o.toString("UTF-8");
        if (code >= 400) { String m = code + ""; try { m = new JSONObject(s).optString("error", m) + " (" + code + ")"; } catch (Exception ignored) {} throw new Exception(m); }
        return s;
    }

    TextView tv(String t, int sp, int col, boolean bold) {
        TextView v = new TextView(this); v.setText(t); v.setTextColor(col); v.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        if (bold) v.setTypeface(Typeface.DEFAULT_BOLD); return v;
    }

    TextView btn(String t, boolean pri) {
        TextView v = tv(t, 15, getColor(pri ? R.color.w_on_pri : R.color.w_text), true);
        v.setGravity(Gravity.CENTER); v.setPadding(dp(18), 0, dp(18), 0);
        GradientDrawable d = new GradientDrawable(); d.setCornerRadius(dp(22)); d.setColor(getColor(pri ? R.color.w_pri : R.color.w_cell)); v.setBackground(d);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(44)); lp.leftMargin = dp(8); v.setLayoutParams(lp);
        return v;
    }

    int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
