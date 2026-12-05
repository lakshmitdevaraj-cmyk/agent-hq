import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import Sidebar from "@/components/Sidebar";
import GlobalSearch from "@/components/GlobalSearch";
import SignInGate from "@/components/SignInGate";
import Today from "@/pages/Today";
import Forms from "@/pages/Forms";
import FormSubmissions from "@/pages/FormSubmissions";
import PublicForm from "@/pages/PublicForm";
import { SendingSection, FooterSection, WritingSection, AiSection, KeysSection, AppearanceSection } from "@/pages/settings/Sections";
import CountryProfiles from "@/pages/settings/CountryProfiles";
import Connections from "@/pages/settings/Connections";
import History from "@/pages/settings/History";
import SettingsLayout from "@/pages/SettingsLayout";
import Outreach from "@/pages/Outreach";
import CampaignDetail from "@/pages/CampaignDetail";
import Prospects from "@/pages/Prospects";
import Inbox from "@/pages/Inbox";
import FollowUps from "@/pages/FollowUps";
import Analytics from "@/pages/Analytics";
import { redirectFor } from "@/lib/nav";

export default function App() {
  return (
    <>
      <SignInGate />
      <Routes>
        <Route path="/form/:slug" element={<PublicForm />} />
        <Route path="/*" element={<Shell />} />
      </Routes>
    </>
  );
}

/** Old addresses of screens that moved go to their new place; anything else unknown goes to Today. */
function Elsewhere() {
  const { pathname, search } = useLocation();
  const to = redirectFor(pathname);
  return <Navigate to={to ? `${to}${search}` : "/"} replace />; // the query goes along: /prospects?lead=<id> still opens the lead
}

function Shell() {
  const loc = useLocation();
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex justify-end px-4 pt-4 lg:px-8">
          <GlobalSearch />
        </header>
        <main className="mx-auto w-full min-w-0 max-w-[1600px] flex-1 px-4 pb-8 pt-4 lg:px-8">
          <ErrorBoundary label="This page" resetKey={loc.pathname}>
            <Routes>
              <Route path="/" element={<Today />} />
              <Route path="/outreach" element={<Outreach />} />
              <Route path="/outreach/:id" element={<CampaignDetail />} />
              <Route path="/leads" element={<Prospects />} />
              <Route path="/followups" element={<FollowUps />} />
              <Route path="/inbox" element={<Inbox />} />
              <Route path="/analytics" element={<Analytics />} />
              <Route path="/settings" element={<SettingsLayout />}>
                <Route index element={<Navigate to="sending" replace />} />
                <Route path="sending" element={<SendingSection />} />
                <Route path="footer" element={<FooterSection />} />
                <Route path="countries" element={<CountryProfiles />} />
                <Route path="writing" element={<WritingSection />} />
                <Route path="forms" element={<Forms />} />
                <Route path="forms/:slug" element={<FormSubmissions />} />
                <Route path="ai" element={<AiSection />} />
                <Route path="keys" element={<KeysSection />} />
                <Route path="connections" element={<Connections />} />
                <Route path="history" element={<History />} />
                <Route path="appearance" element={<AppearanceSection />} />
              </Route>
              <Route path="*" element={<Elsewhere />} />
            </Routes>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
