import { lazy, Suspense } from "react";
import { Route, Switch, Redirect } from "wouter";
import { Analytics } from "@vercel/analytics/react";
import { Loader2 } from "lucide-react";
import Landing from "./pages/Landing";
import AgentDemo from "./pages/AgentDemo";
import VerifyPage from "./pages/Verify";

// Operational pages (proposals, clients, collaborators, admin) are kept because
// they are opened from links sent by email or from the admin area. They are
// loaded on demand so the public pages stay light and do not depend on Firebase.
const ProposalPage = lazy(() => import("./pages/Proposal").then(m => ({ default: m.ProposalPage })));
const ClientLoginPage = lazy(() => import("./pages/ClientLogin"));
const PaymentPage = lazy(() => import("./pages/Payment"));
const Admin = lazy(() => import("./pages/Admin").then(m => ({ default: m.Admin })));
const Quote = lazy(() => import("./pages/Quote"));
const RegisterPage = lazy(() => import("./pages/Register"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const Services = lazy(() => import("./pages/Services").then(m => ({ default: m.Services })));
const ClientPage = lazy(() => import("./pages/Client"));
const CollaboratorPage = lazy(() => import("./pages/Collaborator"));
const TasksPage = lazy(() => import("./pages/Tasks"));

function NotFound() {
  return (
    <div className="ab">
      <div className="ab-center-page">
        <div className="ab-card ab-center-card ab-center">
          <div className="ab-grad-text" style={{ fontSize: 72, fontWeight: 900, lineHeight: 1 }}>404</div>
          <p className="ab-muted" style={{ margin: '14px 0 24px' }}>This page does not exist.</p>
          <a href="/" className="ab-btn ab-btn-primary">Back to home</a>
        </div>
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="ab">
      <div className="ab-center-page"><Loader2 size={32} color="#ff8a4d" className="ab-spin" /></div>
    </div>
  );
}

export default function App() {
  return (
    <>
      <Suspense fallback={<Loading />}>
        <Switch>
          <Route path="/" component={Landing} />
          <Route path="/agent-x402-demo" component={AgentDemo} />
          <Route path="/demo" component={AgentDemo} />
          <Route path="/verify/:hash" component={VerifyPage} />
          <Route path="/payment/:id" component={PaymentPage} />

          {/* Operational routes */}
          <Route path="/proposal/:id" component={ProposalPage} />
          <Route path="/client/login/:token" component={ClientLoginPage} />
          <Route path="/client/login" component={ClientLoginPage} />
          <Route path="/client/:id" component={ClientPage} />
          <Route path="/c/:id" component={ClientPage} />
          <Route path="/client" component={ClientPage} />
          <Route path="/tasks/:id" component={TasksPage} />
          <Route path="/collaborator/:id" component={CollaboratorPage} />
          <Route path="/admin" component={Admin} />
          <Route path="/admin/quote" component={Quote} />
          <Route path="/quote" component={Quote} />
          <Route path="/register" component={RegisterPage} />
          {/* Kept: /register sends new admins to /onboarding first */}
          <Route path="/onboarding" component={Onboarding} />
          {/* Kept: the client area links here to request a service */}
          <Route path="/services" component={Services} />
          <Route path="/servicos" component={Services} />

          {/* Removed: Academy (course page, not linked from the public navigation) */}
          <Route path="/academy"><Redirect to="/" /></Route>

          <Route component={NotFound} />
        </Switch>
      </Suspense>
      <Analytics />
    </>
  );
}
