package nu.retrospelaren.hemmet;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Hämtar widgetarnas läge: en gång i kvarten, strax efter knapptryck och när bussen har gått. */
public class RefreshJob extends JobService {
    @Override public boolean onStartJob(JobParameters p) {
        new Thread(() -> { try { Hem.fetch(getApplicationContext()); } catch (Throwable e) { Hem.report(e); } finally { jobFinished(p, false); } }).start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters p) { return false; }
}
