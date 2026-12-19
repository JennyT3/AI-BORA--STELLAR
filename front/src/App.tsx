import { lazy, Suspense, type ComponentType } from "react";
import { Link, Route, Switch, Redirect } from "wouter";
import { Analytics } from "@vercel/analytics/react";
import { Loader2 } from "lucide-react";
import Landing from "./pages/Landing";
import { isFirebaseConfigured } from "./config/firebase";
import { usePageTitle } from "./hooks/usePageTitle";

const AgentDemo = lazy(() => import("./pages/AgentDemo"));
const VerifyPage = lazy(() => import("./pages/Verify"));
const BovedaPage = lazy(() => import("./pages/Boveda"));

// Operational pages (proposals, clients, collaborators, admin) are kept because
// they are opened from links sent by email or from the admin area. They are
// loaded on demand so the public pages stay light and do not depend on Firebase.
const ProposalPage = lazy(() => import("./pages/Proposal").then(m => ({ default: m.ProposalPage })));
const ClientLoginPage = firebasePage(lazy(() => import("./pages/ClientLogin")));
const PaymentPage = firebasePage(lazy(() => import("./pages/Payment")));
const Admin = firebasePage(lazy(() => import("./pages/Admin").then(m => ({ default: m.Admin }))));
const Quote = lazy(() => import("./pages/Quote"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const Services = firebasePage(lazy(() => import("./pages/Services").then(m => ({ default: m.Services }))));
const ClientPage = firebasePage(lazy(() => import("./pages/Client")));
const CollaboratorPage = firebasePage(lazy(() => import("./pages/Collaborator")));
const TasksPage = firebasePage(lazy(() => import("./pages/Tasks")));

function firebasePage(Page: ComponentType) {
  return isFirebaseConfigured ? Page : FirebaseSetupRequired;
}

function FirebaseSetupRequired() {
  usePageTitle(
    'Firebase Setup Required · AI BORA',
    'Configure Firebase to use the AI BORA operational pages locally.',
  );
  return (
    <div className="ab">
      <div className="ab-center-page">
        <main className="ab-card ab-center-card ab-center">
          <h1>Firebase not configured</h1>
          <p className="ab-muted" style={{ margin: '14px 0 24px' }}>
            Add your Firebase web configuration to <code>front/.env.local</code> to use this page locally.
          </p>
          <Link href="/" className="ab-btn ab-btn-primary">Back to home</Link>
        </main>
      </div>
    </div>
  );
}

function NotFound() {
  usePageTitle('Page Not Found · AI BORA', 'The requested AI BORA page could not be found.');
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
          <Route path="/boveda" component={BovedaPage} />
          <Route path="/vault" component={BovedaPage} />
          <Route path="/verify/:hash" component={VerifyPage} />
          <Route path="/payment/:id" component={PaymentPage} />

          {/* Operational routes */}
          <Route path="/proposal/:id" component={ProposalPage} />
          <Route path="/client/login" component={ClientLoginPage} />
          <Route path="/client/:id" component={ClientPage} />
          <Route path="/c/:id" component={ClientPage} />
          <Route path="/client" component={ClientPage} />
          <Route path="/tasks/:id" component={TasksPage} />
          <Route path="/collaborator/:id" component={CollaboratorPage} />
          <Route path="/admin" component={Admin} />
          <Route path="/admin/quote" component={Quote} />
          <Route path="/quote" component={Quote} />
          <Route path="/register"><Redirect to="/admin" /></Route>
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
