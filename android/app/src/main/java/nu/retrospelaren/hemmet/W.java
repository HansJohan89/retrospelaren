package nu.retrospelaren.hemmet;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;

/** Gemensamt för de tre widgetarna: rita från det sparade läget och hämta nytt i bakgrunden. */
public abstract class W extends AppWidgetProvider {
    @Override public void onUpdate(Context c, AppWidgetManager wm, int[] ids) { kick(c); }
    @Override public void onEnabled(Context c) { kick(c); }
    @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager wm, int id, Bundle o) { Hem.updateAll(c); }

    static void kick(Context c) {
        Hem.updateAll(c);
        Hem.schedule(c);
        try { Hem.act(c, "ref", 0).send(); } catch (Exception ignored) {}
    }
}
