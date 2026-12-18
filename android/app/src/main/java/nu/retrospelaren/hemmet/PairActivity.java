package nu.retrospelaren.hemmet;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

/** hemmet://pair?t=… (från webbläsaren efter inloggning): sparar telefonens nyckel och fortsätter med torrenten som väntade. */
public class PairActivity extends Activity {
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        Uri u = getIntent().getData();
        String t = u == null ? null : u.getQueryParameter("t");
        if (t != null && t.length() > 10) {
            SharedPreferences p = Hem.prefs(this);
            p.edit().putString("phoneKey", t).apply();
            Toast.makeText(this, "Telefonen är ihopkopplad med hemmet", Toast.LENGTH_SHORT).show();
            String m = p.getString("pendMagnet", ""), f = p.getString("pendTorrent", "");
            p.edit().remove("pendMagnet").remove("pendTorrent").apply();
            if (!m.isEmpty()) startActivity(new Intent(this, TorrentActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse(m)));
            else if (!f.isEmpty()) startActivity(new Intent(this, TorrentActivity.class).putExtra("pendTorrent", f));
        }
        finish();
    }
}
