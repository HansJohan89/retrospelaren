package nu.retrospelaren.hemmet;

import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Tryck på ett rum i widgeten: ett stort reglage ovanpå hemskärmen. Dra upp och ner för att dimra; ljuset ändras medan man drar. */
public class DimActivity extends Activity {
    JSONArray ids; int room; int value; boolean on;
    TextView pct, btn;
    Slider slider;
    final ExecutorService net = Executors.newSingleThreadExecutor();
    final Handler h = new Handler(Looper.getMainLooper());
    long lastSent; int sentValue = -1; boolean sentOn; Runnable pending;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        room = getIntent().getIntExtra("room", 0);
        JSONObject j = Hem.cached(this);
        JSONArray rs = j.optJSONArray("rooms");
        JSONObject r = rs != null && room < rs.length() ? rs.optJSONObject(room) : null;
        if (r == null || r.optJSONArray("ids") == null || r.optJSONArray("ids").length() == 0) { finish(); return; }
        ids = r.optJSONArray("ids");
        on = r.optInt("on") > 0;
        value = r.isNull("dim") ? 60 : r.optInt("dim", 60);
        sentValue = value; sentOn = on;

        int fg = getColor(R.color.w_text), sub = getColor(R.color.w_sub);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0x99000000);
        root.setOnClickListener(v -> finish());

        LinearLayout card = new LinearLayout(this); card.setOrientation(LinearLayout.VERTICAL); card.setGravity(Gravity.CENTER_HORIZONTAL);
        GradientDrawable cb = new GradientDrawable(); cb.setColor(getColor(R.color.w_bg)); cb.setCornerRadius(dp(32)); card.setBackground(cb);
        card.setPadding(dp(24), dp(22), dp(24), dp(20));
        card.setClickable(true);   // tryck på kortet stänger inte
        FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(dp(260), FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        card.setLayoutParams(clp);

        TextView name = tv(r.optString("name"), 22, fg, true); card.addView(name);
        pct = tv("", 15, sub, false); card.addView(pct);

        slider = new Slider(this);
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(dp(120), dp(300)); slp.topMargin = dp(16); slp.bottomMargin = dp(16);
        slider.setLayoutParams(slp);
        card.addView(slider);

        btn = tv("", 16, getColor(R.color.w_text), true); btn.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(50)); btn.setLayoutParams(blp);
        btn.setOnClickListener(v -> { on = !on; if (on && value < 5) value = 50; refresh(); send(true); });
        card.addView(btn);

        root.addView(card);
        setContentView(root);
        refresh();
    }

    void refresh() {
        pct.setText(on ? value + " %" : "Släckt");
        btn.setText(on ? "Släck" : "Tänd");
        GradientDrawable d = new GradientDrawable(); d.setCornerRadius(dp(25));
        d.setColor(getColor(on ? R.color.w_cell : R.color.w_on_bg)); btn.setBackground(d);
        btn.setTextColor(getColor(on ? R.color.w_text : R.color.w_on_text));
        slider.invalidate();
    }

    /** Skicka ljusstyrkan, högst fyra gånger i sekunden medan man drar; sista värdet skickas alltid. */
    void send(boolean now) {
        if (pending != null) h.removeCallbacks(pending);
        long wait = now ? 0 : Math.max(0, 250 - (System.currentTimeMillis() - lastSent));
        pending = () -> {
            pending = null;
            if (value == sentValue && on == sentOn) return;
            lastSent = System.currentTimeMillis(); sentValue = value; sentOn = on;
            final String cmd = cmd(on, value);
            net.execute(() -> Hem.send(cmd));
        };
        h.postDelayed(pending, wait);
    }

    String cmd(boolean o, int v) {
        try {
            JSONObject m = new JSONObject();
            for (int i = 0; i < ids.length(); i++) {
                JSONObject s = new JSONObject().put("on", o);
                if (o) s.put("dim", Math.max(1, v));
                m.put(ids.getString(i), s);
            }
            return "lamps-set:" + m;
        } catch (Exception e) { return "lamps-set:{}"; }
    }

    @Override protected void onPause() {
        super.onPause();
        if (pending != null) { h.removeCallbacks(pending); pending.run(); }
        // widgeten visar det nya läget direkt, och det riktiga hämtas strax efter
        try {
            JSONObject j = Hem.cached(this); JSONArray rs = j.optJSONArray("rooms");
            JSONObject r = rs.optJSONObject(room);
            int before = r.optInt("on"), tot = r.optInt("total");
            r.put("on", on ? tot : 0); r.put("dim", on ? value : JSONObject.NULL);
            JSONObject l = j.optJSONObject("lamps");
            if (l != null) l.put("on", Math.max(0, l.optInt("on") - before + (on ? tot : 0)));
            Hem.store(this, j);
            Hem.updateAll(this);
        } catch (Throwable e) { Hem.report(e); }
        Hem.soon(this, Hem.JOB_SOON, 3500);
        Hem.soon(this, Hem.JOB_LATER, 9000);
        if (isFinishing()) net.shutdown();
    }

    @Override protected void onStop() { super.onStop(); if (!isFinishing()) finish(); }

    TextView tv(String t, int sp, int col, boolean bold) {
        TextView v = new TextView(this); v.setText(t); v.setTextColor(col); v.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        if (bold) v.setTypeface(v.getTypeface(), android.graphics.Typeface.BOLD);
        v.setGravity(Gravity.CENTER_HORIZONTAL); return v;
    }

    int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    /** Det stora reglaget: fyllt nerifrån upp, dra var som helst på det. */
    class Slider extends View {
        final Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG), fill = new Paint(Paint.ANTI_ALIAS_FLAG), mark = new Paint(Paint.ANTI_ALIAS_FLAG);
        final RectF r = new RectF(); final Path clip = new Path();
        float downY; int downV; boolean moved;

        Slider(Context c) {
            super(c);
            bg.setColor(c.getColor(R.color.w_cell));
            fill.setColor(c.getColor(R.color.w_pri));
            mark.setColor(c.getColor(R.color.w_on_pri)); mark.setStrokeWidth(dp(4)); mark.setStrokeCap(Paint.Cap.ROUND);
        }

        @Override protected void onDraw(Canvas cv) {
            float w = getWidth(), ht = getHeight(), rad = dp(34);
            r.set(0, 0, w, ht);
            clip.reset(); clip.addRoundRect(r, rad, rad, Path.Direction.CW);
            cv.save(); cv.clipPath(clip);
            cv.drawRect(r, bg);
            if (on) {
                float top = ht - ht * Math.max(2, value) / 100f;
                cv.drawRect(0, top, w, ht, fill);
                if (top > dp(18)) cv.drawLine(w / 2 - dp(16), top + dp(14), w / 2 + dp(16), top + dp(14), mark);
            }
            cv.restore();
        }

        @Override public boolean onTouchEvent(MotionEvent e) {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    getParent().requestDisallowInterceptTouchEvent(true);
                    downY = e.getY(); downV = on ? value : 0; moved = false; return true;
                case MotionEvent.ACTION_MOVE: {
                    float dy = downY - e.getY();
                    if (!moved && Math.abs(dy) < dp(6)) return true;
                    moved = true;
                    int v = Math.round(downV + dy / getHeight() * 100);
                    v = Math.max(0, Math.min(100, v));
                    if (v == 0) { on = false; } else { on = true; value = v; }
                    refresh(); send(false);
                    return true;
                }
                case MotionEvent.ACTION_UP:
                    if (!moved) {   // tryck utan att dra: hoppa till den nivån
                        int v = Math.round((1 - e.getY() / getHeight()) * 100);
                        v = Math.max(1, Math.min(100, v)); on = true; value = v; refresh();
                    }
                    send(true);
                    return true;
                case MotionEvent.ACTION_CANCEL: send(true); return true;
            }
            return super.onTouchEvent(e);
        }
    }
}
