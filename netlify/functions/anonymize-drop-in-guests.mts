// Netlify SCHEDULED function (no HTTP callers): once a day, anonymises every
// drop-in guest whose booking ended more than 30 days ago — the retention
// rule the user decided on 2026-09-26. All the logic lives in the SQL
// function public.anonymize_expired_drop_in_guests() (see
// supabase/applied/booking_guests_anonymize.sql, which says exactly what is
// cleared and what is kept); this only calls it with the service-role client
// and logs the count. Scheduled functions can't be invoked by URL in
// production, so there's no caller to authorize.
import { getAdminClient } from "./_shared/adminClient.js";
import { withErrorReporting } from "./_shared/errorReport.js";
import { json } from "./_shared/http.js";

const functionHandler = async () => {
  const adminClientResult = getAdminClient();
  if (!adminClientResult.ok) {
    // The error text goes into the body so withErrorReporting's alert email says what failed.
    return json({ error: adminClientResult.error }, 500);
  }

  const { data, error } = await adminClientResult.admin.rpc("anonymize_expired_drop_in_guests");
  if (error) {
    return json({ error: `anonymize_expired_drop_in_guests fejlede: ${error.message}` }, 500);
  }
  console.log(`[anonymize-drop-in-guests] anonymised ${data ?? 0} drop-in guest(s)`);
  return new Response(null, { status: 200 });
};

// 03:15 UTC daily — a quiet hour; the exact time doesn't matter for a
// 30-day rule.
// A plain object (no @netlify/functions Config type — not a dependency here);
// Netlify reads `schedule` from it statically at deploy time.
export const config = { schedule: "15 3 * * *" };

// Failures (throws and 5xx answers) are emailed to support; see _shared/errorReport.ts.
export default withErrorReporting("anonymize-drop-in-guests", functionHandler);
