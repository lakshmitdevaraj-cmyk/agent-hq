import { Link } from "react-router-dom";
import PageHeader from "@/components/PageHeader";

/** The home screen. Its contents (S1) come with the next P3 step; until then it shows no numbers rather than made-up ones. */
export default function Today() {
  return (
    <>
      <PageHeader title="Today" />
      <div className="glass p-5 text-sm text-fg2">
        <p>Replies waiting, follow-ups due and today's send plan will appear here in the next step.</p>
        <p className="mt-3 flex flex-wrap gap-4 font-semibold">
          <Link to="/inbox" className="text-primary hover:underline">Open Inbox</Link>
          <Link to="/followups" className="text-primary hover:underline">Open Follow-ups</Link>
          <Link to="/outreach" className="text-primary hover:underline">Open Outreach</Link>
        </p>
      </div>
    </>
  );
}
