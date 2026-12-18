package nu.retrospelaren.hemmet;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONObject;

/** Knapptryck i widgetarna: ritar om direkt (så det känns snabbt), skickar kommandot och hämtar det riktiga läget strax efter. */
public class Act extends BroadcastReceiver {
    @Override public void onReceive(Context ctx, Intent in) {
        final Context c = ctx.getApplicationContext();
        final String a = String.valueOf(in.getAction()).replace("hem.", "");
        final int arg = in.getIntExtra("arg", 0);
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try { run(c, a, arg); } catch (Throwable e) { Hem.report(e); } finally { pr.finish(); }
        }).start();
    }

    static void run(Context c, String a, int arg) throws Exception {
        JSONObject j = Hem.cached(c);
        String cmd = null;
        switch (a) {
            case "ref": Hem.fetch(c); return;
            case "mroom": Hem.nextMusicRoom(c); Hem.updateAll(c); return;
            case "room": {
                JSONArray rs = j.optJSONArray("rooms"); if (rs == null || arg >= rs.length()) break;
                JSONObject r = rs.getJSONObject(arg); JSONArray ids = r.optJSONArray("ids");
                if (ids == null || ids.length() == 0) break;
                boolean turnOn = r.optInt("on") == 0;
                JSONObject map = new JSONObject();
                for (int i = 0; i < ids.length(); i++) map.put(ids.getString(i), new JSONObject().put("on", turnOn));
                cmd = "lamps-set:" + map;
                JSONObject l = j.optJSONObject("lamps");
                if (l != null) l.put("on", Math.max(0, l.optInt("on") - r.optInt("on") + (turnOn ? r.optInt("total") : 0)));
                r.put("on", turnOn ? r.optInt("total") : 0);
                break;
            }
            case "alloff": {
                JSONObject l = j.optJSONObject("lamps"); JSONArray ids = l == null ? null : l.optJSONArray("ids");
                if (ids == null) break;
                JSONObject map = new JSONObject();
                for (int i = 0; i < ids.length(); i++) map.put(ids.getString(i), new JSONObject().put("on", false));
                cmd = "lamps-set:" + map;
                l.put("on", 0);
                JSONArray rs = j.optJSONArray("rooms");
                for (int i = 0; rs != null && i < rs.length(); i++) rs.getJSONObject(i).put("on", 0);
                break;
            }
            case "scene": {
                JSONObject sc = Hem.scene(c, j);
                if (sc != null) cmd = "scene:" + sc.optString("id");
                break;
            }
            case "toggle": case "next": case "prev": case "vol": {
                JSONObject m = Hem.musicNow(c, j); String room = m.optString("room");
                if (room.isEmpty()) break;
                JSONObject o = new JSONObject().put("room", room).put("action", a.equals("vol") ? "vol-rel" : a).put("value", a.equals("vol") ? (Object) arg : JSONObject.NULL);
                cmd = "sonos:" + o;
                if (a.equals("toggle")) m.put("playing", !m.optBoolean("playing"));
                if (a.equals("vol") && !m.isNull("vol")) m.put("vol", Math.max(0, Math.min(100, m.optInt("vol") + arg)));
                break;
            }
        }
        if (cmd == null) { Hem.fetch(c); return; }
        Hem.store(c, j); Hem.updateAll(c);              // direkt på skärmen
        boolean ok = Hem.send(cmd);
        if (!ok) { Hem.prefs(c).edit().putBoolean("err", true).apply(); Hem.updateAll(c); }
        // det riktiga läget: musiken svarar fort, lamporna läses av hubben efter ett par sekunder
        Hem.soon(c, Hem.JOB_SOON, a.equals("room") || a.equals("alloff") || a.equals("scene") ? 3500 : 1500);
        Hem.soon(c, Hem.JOB_LATER, 9000);
    }
}
