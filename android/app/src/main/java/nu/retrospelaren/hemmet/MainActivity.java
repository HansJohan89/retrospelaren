package nu.retrospelaren.hemmet;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Startsidan: lägg till widgetarna och hjälp för låsskärmen. */
public class MainActivity extends Activity {
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        int bg = getColor(R.color.w_bg), fg = getColor(R.color.w_text), sub = getColor(R.color.w_sub), acc = getColor(R.color.w_accent);
        LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL);
        int p = dp(24); l.setPadding(p, dp(56), p, p); l.setBackgroundColor(bg);
        l.addView(text("Hemmet", 32, fg, true));
        previews = new LinearLayout(this); previews.setOrientation(LinearLayout.VERTICAL); l.addView(previews);
        fillPreviews();
        l.addView(text("Widgetar för rummen, ljuset, musiken och bussen. Lägg till dem här, eller håll inne på hemskärmen → Widgetar → Hemmet.", 15, sub, false));
        l.addView(button("Lägg till Rum", RoomsWidget.class, acc));
        l.addView(button("Lägg till Musik", MusicWidget.class, acc));
        l.addView(button("Lägg till Ljuset", LampsWidget.class, acc));
        l.addView(button("Lägg till Bussen", BusWidget.class, acc));
        l.addView(text("Scenen i widgetarna", 20, fg, true));
        l.addView(text("Välj vilken scen rutan i Rum och Ljuset ska starta.", 15, sub, false));
        scenes = new LinearLayout(this); scenes.setOrientation(LinearLayout.VERTICAL); l.addView(scenes);
        fillScenes();
        l.addView(text("Låsskärmen", 20, fg, true));
        l.addView(text("Inställningar → Skärm och tryck → Låsskärm → slå på \"Widgets på låsskärmen\". Svep sedan in från höger på låsskärmen, tryck på pennan och lägg till Hemmet.", 15, sub, false));
        Button o = new Button(this); o.setText("Öppna appen"); o.setOnClickListener(v -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(Hem.BASE + "/app"))));
        l.addView(o);
        ScrollView s = new ScrollView(this); s.setBackgroundColor(bg); s.addView(l);
        setContentView(s);
        new Thread(() -> { try { Hem.fetch(getApplicationContext()); runOnUiThread(() -> { fillScenes(); fillPreviews(); }); } catch (Throwable e) { Hem.report(e); } }).start();
    }

    LinearLayout scenes, previews;

    /** Så här ser widgetarna ut just nu (samma ritning som på hemskärmen). */
    void fillPreviews() {
        if (previews == null) return;
        previews.removeAllViews();
        org.json.JSONObject j = Hem.cached(this);
        android.widget.LinearLayout row = new android.widget.LinearLayout(this);
        preview(previews, Hem.rooms(this, j), 340, 250);
        preview(previews, Hem.music(this, j), 340, 175);
        previews.addView(row);
        preview(row, Hem.lamps(this, j), 166, 166);
        preview(row, Hem.bus(this, j), 166, 166);
    }

    void preview(LinearLayout parent, android.widget.RemoteViews rv, int w, int h) {
        android.widget.FrameLayout f = new android.widget.FrameLayout(this);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(w), dp(h)); lp.topMargin = dp(10); lp.rightMargin = dp(8);
        f.setLayoutParams(lp);
        try { f.addView(rv.apply(this, f)); }
        catch (Throwable e) { Hem.report(e); f.addView(text("Kunde inte rita widgeten: " + e, 13, 0xffcc4444, false)); }
        parent.addView(f);
    }

    /** Scenerna från servern: tryck för att välja den som widgetarna visar. */
    void fillScenes() {
        if (scenes == null) return;
        scenes.removeAllViews();
        org.json.JSONObject j = Hem.cached(this), cur = Hem.scene(this, j);
        org.json.JSONArray s = j.optJSONArray("scenes");
        if (s == null || s.length() == 0) { scenes.addView(text("Inga scener än (de byggs i appen).", 14, getColor(R.color.w_sub), false)); return; }
        for (int i = 0; i < s.length(); i++) {
            org.json.JSONObject sc = s.optJSONObject(i);
            boolean on = cur != null && cur.optString("id").equals(sc.optString("id"));
            Button v = new Button(this); v.setText((on ? "★  " : "") + sc.optString("name")); v.setAllCaps(false);
            v.setTextColor(getColor(on ? R.color.w_on_text : R.color.w_text));
            GradientDrawable d = new GradientDrawable(); d.setColor(getColor(on ? R.color.w_on_bg : R.color.w_cell)); d.setCornerRadius(dp(18)); v.setBackground(d);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(46)); lp.topMargin = dp(6); v.setLayoutParams(lp);
            final String id = sc.optString("id");
            v.setOnClickListener(x -> { Hem.prefs(this).edit().putString("scene", id).apply(); Hem.updateAll(this); fillScenes(); });
            scenes.addView(v);
        }
    }

    TextView text(String t, int sp, int col, boolean bold) {
        TextView v = new TextView(this); v.setText(t); v.setTextColor(col); v.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        if (bold) v.setTypeface(v.getTypeface(), android.graphics.Typeface.BOLD);
        v.setPadding(0, dp(bold ? 20 : 6), 0, dp(6)); return v;
    }

    Button button(String t, Class<?> cls, int col) {
        Button v = new Button(this); v.setText(t); v.setAllCaps(false); v.setTextColor(getColor(R.color.w_on_pri)); v.setGravity(Gravity.CENTER);
        GradientDrawable d = new GradientDrawable(); d.setColor(col); d.setCornerRadius(dp(24)); v.setBackground(d);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52)); lp.topMargin = dp(10); v.setLayoutParams(lp);
        v.setOnClickListener(x -> AppWidgetManager.getInstance(this).requestPinAppWidget(new ComponentName(this, cls), null, null));
        return v;
    }

    int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
