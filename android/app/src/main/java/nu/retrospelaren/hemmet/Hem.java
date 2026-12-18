package nu.retrospelaren.hemmet;

import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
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
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Allt widgetarna delar: hämta läget från servern, skicka kommandon och rita de fyra widgetarna. */
final class Hem {
    static final String BASE = "https://retrospelaren-production.up.railway.app";
    static final int[] CELLS = {R.id.c0, R.id.c1, R.id.c2, R.id.c3, R.id.c4, R.id.c5};
    static final int[] NAMES = {R.id.c0n, R.id.c1n, R.id.c2n, R.id.c3n, R.id.c4n, R.id.c5n};
    static final int[] STATES = {R.id.c0s, R.id.c1s, R.id.c2s, R.id.c3s, R.id.c4s, R.id.c5s};
    static final int[] ICONS = {R.id.c0i, R.id.c1i, R.id.c2i, R.id.c3i, R.id.c4i, R.id.c5i};
    static final int[] BARS = {R.id.c0b, R.id.c1b, R.id.c2b, R.id.c3b, R.id.c4b, R.id.c5b};

    // jobb (JobScheduler): hämta läget en gång i kvarten, och strax efter ett knapptryck
    static final int JOB_PERIODIC = 1, JOB_SOON = 2, JOB_LATER = 3, JOB_BUS = 4;

    private Hem() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("hem", Context.MODE_PRIVATE); }

    static JSONObject cached(Context c) {
        try { return new JSONObject(prefs(c).getString("json", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    static void store(Context c, JSONObject j) { prefs(c).edit().putString("json", j.toString()).apply(); }

    // ---------- nätet ----------
    static byte[] get(String url, int timeout) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(timeout); h.setReadTimeout(timeout); h.setUseCaches(false);
        try (InputStream in = h.getInputStream()) {
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[8192]; int n;
            while ((n = in.read(b)) > 0) o.write(b, 0, n);
            return o.toByteArray();
        } finally { h.disconnect(); }
    }

    /** Hämta läget och rita om (ett nytt försök om nätet hackar). Körs i en bakgrundstråd. */
    static synchronized void fetch(Context c) {
        JSONObject j = null; Exception last = null;
        for (int k = 0; k < 2 && j == null; k++) {
            try { j = new JSONObject(new String(get(BASE + "/api/widget", 7000), "UTF-8")); }
            catch (Exception e) { last = e; try { Thread.sleep(800); } catch (InterruptedException ignored) {} }
        }
        // varför det inte gick (högst en gång i timmen), så att felet syns på servern
        if (j == null && last != null && System.currentTimeMillis() - prefs(c).getLong("errRep", 0) > 3600_000L) {
            prefs(c).edit().putLong("errRep", System.currentTimeMillis()).apply();
            report(last);
        }
        if (j != null) {
            store(c, j);
            prefs(c).edit().putBoolean("err", false).putLong("okAt", System.currentTimeMillis()).apply();
            art(c, musicNow(c, j).optString("art"));
            try { busJob(c, j); } catch (Throwable e) { report(e); }
        } else {
            prefs(c).edit().putBoolean("err", true).apply();
        }
        updateAll(c);
    }

    /** Skicka ett kommando; ett nytt försök om det inte gick fram. */
    static boolean send(String cmd) {
        for (int k = 0; k < 2; k++) {
            try { get(BASE + "/api/send?c=" + URLEncoder.encode(cmd, "UTF-8"), 5000); return true; }
            catch (Exception e) { try { Thread.sleep(600); } catch (InterruptedException ignored) {} }
        }
        return false;
    }

    /** Skivomslaget sparas som fil med rundade hörn, så att widgeten kan ritas utan nät. */
    static void art(Context c, String url) {
        SharedPreferences p = prefs(c);
        if (url == null || url.isEmpty() || url.equals(p.getString("artUrl", ""))) return;
        try {
            byte[] d = get(url, 7000);
            Bitmap b = BitmapFactory.decodeByteArray(d, 0, d.length);
            if (b == null) return;
            int S = 300;
            Bitmap s = Bitmap.createScaledBitmap(b, S, S, true);
            Bitmap r = Bitmap.createBitmap(S, S, Bitmap.Config.ARGB_8888);
            Paint pa = new Paint(Paint.ANTI_ALIAS_FLAG); pa.setShader(new BitmapShader(s, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
            new Canvas(r).drawRoundRect(new RectF(0, 0, S, S), S * 0.17f, S * 0.17f, pa);
            try (FileOutputStream o = new FileOutputStream(new File(c.getCacheDir(), "art.png"))) { r.compress(Bitmap.CompressFormat.PNG, 100, o); }
            p.edit().putString("artUrl", url).apply();
        } catch (Exception ignored) {}
    }

    /** Ett fel som inte ska krascha appen: skicka det till servern så att det kan rättas. */
    static void report(Throwable e) {
        java.io.StringWriter sw = new java.io.StringWriter(); e.printStackTrace(new java.io.PrintWriter(sw));
        final String t = "Hemmet (fångat fel) · Android " + android.os.Build.VERSION.RELEASE + "\n" + sw;
        new Thread(() -> App.post(t)).start();
    }

    // ---------- jobben ----------
    static void schedule(Context c) {
        try { schedule0(c); } catch (Throwable e) { report(e); }
    }

    static void schedule0(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js.getPendingJob(JOB_PERIODIC) != null) return;
        js.schedule(new JobInfo.Builder(JOB_PERIODIC, new ComponentName(c, RefreshJob.class))
                .setPeriodic(15 * 60_000L).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(false).build());
    }

    /** Hämta läget om en stund (efter ett knapptryck: hubben har då hunnit läsa av lamporna). */
    static void soon(Context c, int id, long ms) {
        try { soon0(c, id, ms); } catch (Throwable e) { report(e); }
    }

    static void soon0(Context c, int id, long ms) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        js.schedule(new JobInfo.Builder(id, new ComponentName(c, RefreshJob.class))
                .setMinimumLatency(ms).setOverrideDeadline(ms + 4000).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build());
    }

    /** Bussen: hämta nytt läge strax efter att den gått. */
    static void busJob(Context c, JSONObject j) {
        JSONObject b = j.optJSONObject("bus");
        if (b == null) return;
        long ms = b.optLong("eta") * 1000 - System.currentTimeMillis() + 90_000;
        if (ms > 0 && ms < 3 * 3600_000L) soon(c, JOB_BUS, ms);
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

    /** Scenen som visas: den man valt i appen Hemmet, annars den första. */
    static JSONObject scene(Context c, JSONObject j) {
        JSONArray s = j.optJSONArray("scenes");
        if (s == null || s.length() == 0) return null;
        String pick = prefs(c).getString("scene", "");
        for (int i = 0; i < s.length(); i++) if (s.optJSONObject(i).optString("id").equals(pick)) return s.optJSONObject(i);
        return s.optJSONObject(0);
    }

    // ---------- knapparna ----------
    static PendingIntent act(Context c, String a, int arg) {
        Intent i = new Intent(c, Act.class).setAction("hem." + a).putExtra("arg", arg);
        return PendingIntent.getBroadcast(c, (a.hashCode() * 31 + arg), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static PendingIntent dim(Context c, int room) {
        Intent i = new Intent(c, DimActivity.class).putExtra("room", room).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        return PendingIntent.getActivity(c, 100 + room, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static PendingIntent open(Context c, String path, int code) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(BASE + path)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_IMMUTABLE);
    }

    // ---------- rita ----------
    static void updateAll(Context c) {
        try { draw(c); } catch (Throwable e) { report(e); }
    }

    static void draw(Context c) {
        AppWidgetManager wm = AppWidgetManager.getInstance(c);
        JSONObject j = cached(c);
        for (int id : wm.getAppWidgetIds(new ComponentName(c, RoomsWidget.class))) wm.updateAppWidget(id, rooms(c, j));
        for (int id : wm.getAppWidgetIds(new ComponentName(c, MusicWidget.class))) wm.updateAppWidget(id, music(c, j));
        for (int id : wm.getAppWidgetIds(new ComponentName(c, LampsWidget.class))) wm.updateAppWidget(id, lamps(c, j));
        for (int id : wm.getAppWidgetIds(new ComponentName(c, BusWidget.class))) wm.updateAppWidget(id, bus(c, j));
    }

    static String hhmm(long ms) { return new SimpleDateFormat("HH:mm", new Locale("sv", "SE")).format(new Date(ms)); }

    /** "uppdaterad 12:04" eller "ingen kontakt". */
    static String foot(Context c) {
        SharedPreferences p = prefs(c);
        long at = p.getLong("okAt", 0);
        if (p.getBoolean("err", false)) return "●  ingen kontakt med servern · tryck här för att försöka igen";
        if (at == 0) return "hämtar…";
        long ago = System.currentTimeMillis() - at;
        return "●  uppdaterad " + (ago < 90_000 ? "nyss" : hhmm(at)) + " · lampan tänder/släcker, rutan dimrar";
    }

    static RemoteViews rooms(Context c, JSONObject j) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.w_rooms);
        JSONObject l = j.optJSONObject("lamps");
        int on = l == null ? 0 : l.optInt("on"), tot = l == null ? 0 : l.optInt("total");
        SharedPreferences p = prefs(c);
        String when = p.getBoolean("err", false) ? "ingen kontakt · tryck för att försöka igen"
                : p.getLong("okAt", 0) == 0 ? "hämtar…" : hhmm(p.getLong("okAt", 0));
        v.setTextViewText(R.id.h_sub, (l == null ? "" : (on == 0 ? "Allt släckt" : on + " av " + tot + " tända") + "  ·  ") + when);
        v.setOnClickPendingIntent(R.id.h_title, p.getBoolean("err", false) ? act(c, "ref", 0) : open(c, "/app?tab=hem", 7));
        v.setOnClickPendingIntent(R.id.h_off, act(c, "alloff", 0));
        JSONArray rs = j.optJSONArray("rooms"); if (rs == null) rs = new JSONArray();
        JSONObject sc = scene(c, j);
        int nr = Math.min(rs.length(), sc == null ? 6 : 5), items = nr + (sc == null ? 0 : 1);
        // rutorna fördelas jämnt: 4 blir 2+2, 5 blir 3+2, upp till 3 blir en rad
        int top = items <= 3 ? items : items == 4 ? 2 : 3;
        int[] slot = new int[items];
        for (int k = 0; k < items; k++) slot[k] = k < top ? k : 3 + (k - top);
        for (int i = 0; i < 6; i++) v.setViewVisibility(CELLS[i], View.GONE);
        v.setViewVisibility(R.id.row1, items > 3 ? View.VISIBLE : View.GONE);
        for (int k = 0; k < items; k++) {
            int i = slot[k], cell = CELLS[i];
            v.setViewVisibility(cell, View.VISIBLE);
            if (k == nr) {                            // sista rutan: scenen
                v.setTextViewText(NAMES[i], sc.optString("name")); v.setTextViewText(STATES[i], "Scen");
                v.setInt(cell, "setBackgroundResource", R.drawable.tile_scene);
                v.setViewVisibility(BARS[i], View.GONE);
                v.setImageViewResource(ICONS[i], R.drawable.i_star); v.setInt(ICONS[i], "setBackgroundResource", R.drawable.circ);
                v.setColorStateList(NAMES[i], "setTextColor", R.color.w_text);
                v.setColorStateList(STATES[i], "setTextColor", R.color.w_sub);
                v.setOnClickPendingIntent(cell, act(c, "scene", 0));
                v.setOnClickPendingIntent(ICONS[i], act(c, "scene", 0));
                continue;
            }
            JSONObject r = rs.optJSONObject(k);
            int ron = r.optInt("on"), rtot = r.optInt("total");
            boolean lit = ron > 0;
            int dim = r.isNull("dim") ? -1 : r.optInt("dim", -1);
            int shown = dim >= 0 ? dim : 100;
            v.setTextViewText(NAMES[i], r.optString("name"));
            v.setTextViewText(STATES[i], rtot == 0 ? "inga lampor" : !lit ? "Släckt" : dim >= 0 ? dim + " %" : "Tänt");
            // tänt rum: rutan fylls med varmt ljus lika långt som ljusstyrkan
            v.setInt(cell, "setBackgroundResource", lit ? 0 : R.drawable.tile);
            v.setViewVisibility(BARS[i], lit ? View.VISIBLE : View.GONE);
            v.setProgressBar(BARS[i], 100, Math.max(12, shown), false);
            boolean darkText = lit && shown >= 45;
            v.setColorStateList(NAMES[i], "setTextColor", !lit ? R.color.w_text : darkText ? R.color.w_lit_text : R.color.w_lit_soft);
            v.setColorStateList(STATES[i], "setTextColor", !lit ? R.color.w_sub : darkText ? R.color.w_lit_sub : R.color.w_lit_soft);
            v.setImageViewResource(ICONS[i], lit ? R.drawable.i_bulb_lit : R.drawable.i_bulb);
            v.setInt(ICONS[i], "setBackgroundResource", lit ? R.drawable.circ_lit : R.drawable.circ);
            // lampikonen: tänd/släck; resten av rutan: reglaget för att dimra
            v.setOnClickPendingIntent(ICONS[i], act(c, "room", k));
            v.setOnClickPendingIntent(cell, rtot == 0 ? act(c, "ref", 0) : dim(c, k));
        }
        return v;
    }

    static RemoteViews music(Context c, JSONObject j) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.w_music);
        JSONObject m = musicNow(c, j);
        String room = m.optString("room", "");
        boolean err = prefs(c).getBoolean("err", false);
        v.setTextViewText(R.id.h_sub, err ? "ingen kontakt" : room.isEmpty() ? "♪" : "♪ " + room + "  ▾");
        v.setOnClickPendingIntent(R.id.h_sub, act(c, err ? "ref" : "mroom", 0));
        String t = m.optString("title", "");
        v.setTextViewText(R.id.title, t.isEmpty() ? "Inget spelas" : t);
        v.setTextViewText(R.id.artist, m.optString("artist", ""));
        v.setOnClickPendingIntent(R.id.title, open(c, "/app?tab=musik", 8));
        Bitmap b = null;
        if (!m.optString("art").isEmpty() && m.optString("art").equals(prefs(c).getString("artUrl", "")))
            b = BitmapFactory.decodeFile(new File(c.getCacheDir(), "art.png").getPath());
        if (b != null) v.setImageViewBitmap(R.id.art, b); else v.setImageViewResource(R.id.art, R.drawable.art_none);
        v.setOnClickPendingIntent(R.id.art, open(c, "/app?tab=musik", 8));
        v.setImageViewResource(R.id.b_play, m.optBoolean("playing") ? R.drawable.i_pause2 : R.drawable.i_play2);
        v.setOnClickPendingIntent(R.id.b_play, act(c, "toggle", 0));
        v.setOnClickPendingIntent(R.id.b_next, act(c, "next", 0));
        v.setOnClickPendingIntent(R.id.b_prev, act(c, "prev", 0));
        v.setOnClickPendingIntent(R.id.b_minus, act(c, "vol", -4));
        v.setOnClickPendingIntent(R.id.b_plus, act(c, "vol", 4));
        int vol = m.isNull("vol") ? -1 : m.optInt("vol", -1);
        v.setProgressBar(R.id.vol, 100, Math.max(0, vol), false);
        v.setTextViewText(R.id.voln, vol < 0 ? "" : String.valueOf(vol));
        return v;
    }

    static RemoteViews lamps(Context c, JSONObject j) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.w_lamps);
        JSONObject l = j.optJSONObject("lamps");
        int on = l == null ? 0 : l.optInt("on");
        boolean err = prefs(c).getBoolean("err", false);
        v.setTextViewText(R.id.big, l == null ? "–" : on == 0 ? "Allt släckt" : on + " tända");
        v.setTextViewText(R.id.small, err ? "ingen kontakt" : on == 0 ? "inga lampor på" : "tryck: släck allt");
        v.setInt(R.id.b_off, "setBackgroundResource", on > 0 ? R.drawable.tile_on : R.drawable.tile);
        v.setImageViewResource(R.id.b_offi, on > 0 ? R.drawable.i_power_on : R.drawable.i_power);
        v.setColorStateList(R.id.big, "setTextColor", on > 0 ? R.color.w_on_text : R.color.w_text);
        v.setColorStateList(R.id.small, "setTextColor", on > 0 ? R.color.w_on_sub : R.color.w_sub);
        v.setOnClickPendingIntent(R.id.b_off, act(c, err ? "ref" : "alloff", 0));
        JSONObject sc = scene(c, j);
        v.setViewVisibility(R.id.b_scene, sc == null ? View.GONE : View.VISIBLE);
        if (sc != null) { v.setTextViewText(R.id.scene, sc.optString("name")); v.setOnClickPendingIntent(R.id.b_scene, act(c, "scene", 0)); }
        return v;
    }

    static RemoteViews bus(Context c, JSONObject j) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.w_bus);
        JSONObject b = j.optJSONObject("bus");
        long now = System.currentTimeMillis();
        v.setOnClickPendingIntent(android.R.id.background, act(c, "ref", 0));
        if (b == null || b.optLong("eta") * 1000 < now - 60_000) {
            v.setTextViewText(R.id.line, "Bussen");
            v.setViewVisibility(R.id.cd, View.GONE); v.setViewVisibility(R.id.none, View.VISIBLE); v.setViewVisibility(R.id.late, View.GONE);
            v.setTextViewText(R.id.none, prefs(c).getBoolean("err", false) ? "Ingen kontakt" : "Ingen buss snart");
            v.setTextViewText(R.id.when, "tryck för att uppdatera");
            return v;
        }
        long eta = b.optLong("eta") * 1000;
        String dest = b.optString("dest", "");
        v.setTextViewText(R.id.line, b.optString("line") + (dest.isEmpty() ? "" : " → " + dest));
        v.setViewVisibility(R.id.none, View.GONE); v.setViewVisibility(R.id.cd, View.VISIBLE);
        // nedräkningen räknar själv på telefonen, utan att widgeten behöver uppdateras
        v.setChronometer(R.id.cd, SystemClock.elapsedRealtime() + (eta - now), null, true);
        v.setChronometerCountDown(R.id.cd, true);
        String stop = b.optString("stop", "");
        v.setTextViewText(R.id.when, (stop.isEmpty() ? "" : stop + " ") + hhmm(eta));
        int late = b.isNull("delay") ? 0 : b.optInt("delay", 0);
        v.setViewVisibility(R.id.late, late >= 60 ? View.VISIBLE : View.GONE);
        if (late >= 60) v.setTextViewText(R.id.late, "försenad " + Math.round(late / 60f) + " min");
        return v;
    }
}
