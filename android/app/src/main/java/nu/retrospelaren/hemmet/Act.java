package nu.retrospelaren.hemmet;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONObject;

/** Knapptryck i widgetarna. Ritar om direkt (så det känns snabbt), skickar kommandot och hämtar sedan det riktiga läget. */
public class Act extends BroadcastReceiver {
    @Override public void onReceive(Context ctx, Intent in) {
        final Context c = ctx.getApplicationContext();
        final String a = String.valueOf(in.getAction()).replace("hem.", "");
        final int arg = in.getIntExtra("arg", 0);
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try { run(c, a, arg); } catch (Exception ignored) {} finally { pr.finish(); }
        }).start();
    }

    static void run(Context c, String a, int arg) throws Exception {
        JSONObject j = Hem.cached(c);
        String cmd = null; boolean wait = true;
        switch (a) {
            case "ref": wait = false; break;
            case "mroom": Hem.nextMusicRoom(c); Hem.updateAll(c); wait = false; break;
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
            case "toggle": case "next": case "prev": case "vol": {
                JSONObject m = Hem.musicNow(c, j); String room = m.optString("room");
                if (room.isEmpty()) break;
                JSONObject o = new JSONObject().put("room", room).put("action", a.equals("vol") ? "vol-rel" : a).put("value", a.equals("vol") ? (Object) arg : JSONObject.NULL);
                cmd = "sonos:" + o;
                if (a.equals("toggle")) m.put("playing", !m.optBoolean("playing"));
                break;
            }
        }
        if (cmd != null) { Hem.store(c, j); Hem.updateAll(c); Hem.send(cmd); }
        if (wait) Thread.sleep(1800);
        Hem.fetch(c);
    }
}
