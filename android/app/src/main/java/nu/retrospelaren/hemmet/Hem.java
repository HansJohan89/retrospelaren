package nu.retrospelaren.hemmet;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;

/** Allt widgetarna delar: hämta läget från servern, skicka kommandon och rita de tre widgetarna. */
final class Hem {
    static final String BASE = "https://retrospelaren-production.up.railway.app";
    static final int[] CELLS = {R.id.c0, R.id.c1, R.id.c2, R.id.c3, R.id.c4, R.id.c5};
    static final int[] NAMES = {R.id.c0n, R.id.c1n, R.id.c2n, R.id.c3n, R.id.c4n, R.id.c5n};
    static final int[] STATES = {R.id.c0s, R.id.c1s, R.id.c2s, R.id.c3s, R.id.c4s, R.id.c5s};

    private Hem() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("hem", Context.MODE_PRIVATE); }

    static JSONObject cached(Context c) {
        try { return new JSONObject(prefs(c).getString("json", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    static void store(Context c, JSONObject j) { prefs(c).edit().putString("json", j.toString()).apply(); }

    // ---------- nätet ----------
    static byte[] get(String url) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(6000); h.setReadTimeout(8000); h.setUseCaches(false);
        try (InputStream in = h.getInputStream()) {
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[8192]; int n;
            while ((n = in.read(b)) > 0) o.write(b, 0, n);
            return o.toByteArray();
        } finally { h.disconnect(); }
    }

    /** Hämta läget och rita om. Körs i en bakgrundstråd. */
    static void fetch(Context c) {
        try {
            JSONObject j = new JSONObject(new String(get(BASE + "/api/widget"), "UTF-8"));
            store(c, j);
            prefs(c).edit().putBoolean("err", false).apply();
            art(c, musicNow(c, j).optString("art"));
        } catch (Exception e) {
            prefs(c).edit().putBoolean("err", true).apply();
        }
        updateAll(c);
    }

    static void send(String cmd) {
        try { get(BASE + "/api/send?c=" + URLEncoder.encode(cmd, "UTF-8")); } catch (Exception ignored) {}
    }

    /** Skivomslaget sparas som fil så att widgeten kan ritas utan nät. */
    static void art(Context c, String url) {
        SharedPreferences p = prefs(c);
        if (url == null || url.isEmpty() || url.equals(p.getString("artUrl", ""))) return;
        try {
            byte[] d = get(url);
            Bitmap b = BitmapFactory.decodeByteArray(d, 0, d.length);
            if (b == null) return;
            Bitmap s = Bitmap.createScaledBitmap(b, 160, 160, true);
            try (FileOutputStream o = new FileOutputStream(new File(c.getCacheDir(), "art.png"))) { s.compress(Bitmap.CompressFormat.PNG, 100, o); }
            p.edit().putString("artUrl", url).apply();
        } catch (Exception ignored) {}
    }

    // ---------- musiken: vilket rum widgeten visar ----------
    /** Valt rum i 30 minuter efter att man tryckt på rumsnamnet, annars det rum som spelar. */
    static JSONObject musicNow(Context c, JSONObject j) {
        JSONArray m = j.optJSONArray("music");
        if (m == null || m.length() == 0) return new JSONObject();
        SharedPreferences p = prefs(c);
        String pick = System.currentTimeMillis() - p.getLong("mroomAt", 0) < 30 * 60_000 ? p.getString("mroom", "") : "";
        JSONObject playing = null;
        for (int i = 0; i < m.length(); i++) {
            JSONObject r = m.optJSONObject(i);
            if (r.optString("room").equals(pick)) return r;
            if (playing == null && r.optBoolean("playing")) playing = r;
        }
        if (playing != null) return playing;
        for (int i = 0; i < m.length(); i++) if (m.optJSONObject(i).optString("room").equals("Vardagsrum")) return m.optJSONObject(i);
        return m.optJSONObject(0);
    }

    static void nextMusicRoom(Context c) {
        JSONObject j = cached(c); JSONArray m = j.optJSONArray("music");
        if (m == null || m.length() == 0) return;
        String cur = musicNow(c, j).optString("room"); int k = 0;
        for (int i = 0; i < m.length(); i++) if (m.optJSONObject(i).optString("room").equals(cur)) k = i;
        String nx = m.optJSONObject((k + 1) % m.length()).optString("room");
        prefs(c).edit().putString("mroom", nx).putLong("mroomAt", System.currentTimeMillis()).apply();
    }

    // ---------- knapparna ----------
    static PendingIntent act(Context c, String a, int arg) {
        Intent i = new Intent(c, Act.class).setAction("hem." + a).putExtra("arg", arg);
        return PendingIntent.getBroadcast(c, (a.hashCode() * 31 + arg), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static PendingIntent open(Context c) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(BASE + "/app")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, 7, i, PendingIntent.FLAG_IMMUTABLE);
    }

    /** Uppdatera var 15:e minut medan telefonen är vaken (väcker den inte). */
    static void schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        am.setInexactRepeating(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + AlarmManager.INTERVAL_FIFTEEN_MINUTES,
                AlarmManager.INTERVAL_FIFTEEN_MINUTES, act(c, "ref", 0));
    }

    // ---------- rita ----------
    static void updateAll(Context c) {
        AppWidgetManager wm = AppWidgetManager.getInstance(c);
        JSONObject j = cached(c);
        for (int id : wm.getAppWidgetIds(new ComponentName(c, RoomsWidget.class))) wm.updateAppWidget(id, rooms(c, j));
        for (int id : wm.getAppWidgetIds(new ComponentName(c, MusicWidget.class))) wm.updateAppWidget(id, music(c, j));
        for (int id : wm.getAppWidgetIds(new ComponentName(c, LampsWidget.class))) wm.updateAppWidget(id, lamps(c, j));
    }

    static String lampText(JSONObject j) {
        JSONObject l = j.optJSONObject("lamps");
        if (l == null) return "";
        int on = l.optInt("on"), tot = l.optInt("total");
        return on == 0 ? "Alla släckta" : on + " av " + tot + " tända";
    }

    static void header(Context c, RemoteViews v, String sub) {
        boolean err = prefs(c).getBoolean("err", false);
        v.setTextViewText(R.id.h_sub, err ? "ingen kontakt" : sub);
        v.setOnClickPendingIntent(R.id.h_title, open(c));
        v.setOnClickPendingIntent(R.id.h_ref, act(c, "ref", 0));
    }

    static RemoteViews rooms(Context c, JSONObject j) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.w_rooms);
        header(c, v, lampText(j));
        JSONArray rs = j.optJSONArray("rooms"); if (rs == null) rs = new JSONArray();
        int n = Math.min(rs.length(), 5);
        for (int i = 0; i < 6; i++) {
            int cell = CELLS[i];
            if (i == n) {                      // sista rutan: Släck allt
                v.setViewVisibility(cell, View.VISIBLE);
                v.setTextViewText(NAMES[i], "Släck allt"); v.setTextViewText(STATES[i], "alla rum");
                v.setInt(cell, "setBackgroundResource", R.drawable.cell_warn);
                v.setColorStateList(NAMES[i], "setTextColor", R.color.w_warn_text);
                v.setColorStateList(STATES[i], "setTextColor", R.color.w_warn_text);
                v.setOnClickPendingIntent(cell, act(c, "alloff", 0));
                continue;
            }
            if (i > n) { v.setViewVisibility(cell, View.INVISIBLE); continue; }
            JSONObject r = rs.optJSONObject(i);
            int on = r.optInt("on"), tot = r.optInt("total");
            boolean lit = on > 0;
            v.setViewVisibility(cell, View.VISIBLE);
            v.setTextViewText(NAMES[i], r.optString("name"));
            v.setTextViewText(STATES[i], tot == 0 ? "inga lampor" : !lit ? "släckt" : tot == 1 ? "tänd" : on + " av " + tot);
            v.setInt(cell, "setBackgroundResource", lit ? R.drawable.cell_on : R.drawable.cell);
            v.setColorStateList(NAMES[i], "setTextColor", lit ? R.color.w_on_text : R.color.w_text);
            v.setColorStateList(STATES[i], "setTextColor", lit ? R.color.w_on_sub : R.color.w_sub);
            v.setOnClickPendingIntent(cell, act(c, "room", i));
        }
        return v;
    }

    static RemoteViews music(Context c, JSONObject j) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.w_music);
        JSONObject m = musicNow(c, j);
        String room = m.optString("room", "");
        header(c, v, room.isEmpty() ? "" : "♪ " + room + "  ⇄");
        v.setOnClickPendingIntent(R.id.h_sub, act(c, "mroom", 0));
        String t = m.optString("title", "");
        v.setTextViewText(R.id.title, t.isEmpty() ? "Inget spelas" : t);
        v.setTextViewText(R.id.artist, m.optString("artist", ""));
        Bitmap b = null;
        if (!m.optString("art").isEmpty() && m.optString("art").equals(prefs(c).getString("artUrl", "")))
            b = BitmapFactory.decodeFile(new File(c.getCacheDir(), "art.png").getPath());
        if (b != null) v.setImageViewBitmap(R.id.art, b); else v.setImageViewResource(R.id.art, R.drawable.i_note);
        v.setImageViewResource(R.id.b_playi, m.optBoolean("playing") ? R.drawable.i_pause : R.drawable.i_play);
        v.setOnClickPendingIntent(R.id.b_play, act(c, "toggle", 0));
        v.setOnClickPendingIntent(R.id.b_next, act(c, "next", 0));
        v.setOnClickPendingIntent(R.id.b_prev, act(c, "prev", 0));
        v.setOnClickPendingIntent(R.id.b_minus, act(c, "vol", -4));
        v.setOnClickPendingIntent(R.id.b_plus, act(c, "vol", 4));
        return v;
    }

    static RemoteViews lamps(Context c, JSONObject j) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.w_lamps);
        header(c, v, "");
        JSONObject l = j.optJSONObject("lamps");
        int on = l == null ? 0 : l.optInt("on"), tot = l == null ? 0 : l.optInt("total");
        v.setTextViewText(R.id.big, l == null ? "–" : on + " / " + tot);
        v.setTextViewText(R.id.small, on == 0 ? "alla släckta" : "tända");
        v.setOnClickPendingIntent(R.id.b_off, act(c, "alloff", 0));
        return v;
    }
}
