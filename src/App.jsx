import { getCurrentUserEmail, getUserStorageInfo } from './utils/getCurrentUserEmail';
import { toHtml } from './utils/draftUtils';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useApp } from './state/appStore';
import { useProjects } from './hooks/useProjects';
import { useEmails } from './hooks/useEmails';
import { useInvoices } from './hooks/useInvoices';
import sb from './supabaseClient';

// Layout
import Sidebar from './components/layout/Sidebar';
import TopBar from './components/layout/TopBar';
import Dashboard from './components/layout/Dashboard';
import Settings from './components/layout/Settings';
import AdminUsers from './components/layout/AdminUsers';
import HelpTickets from './components/layout/HelpTickets';
import SupportAccessPrompt from './components/layout/SupportAccessPrompt';
import { isSupportMode } from './utils/supportMode';
import UpgradePrompt from './components/layout/UpgradePrompt';
import LoginScreen, { markHasAccount } from './components/layout/LoginScreen';
import LandingPage from './components/layout/LandingPage';
import SplashScreen from './components/layout/SplashScreen';

// Features
import ProjectList from './components/projects/ProjectList';
import ProjectDetail from './components/projects/ProjectDetailNoticeWorkflow';
import PMProjectDetail from './components/projects/PMProjectDetail';
import Inbox from './components/email/Inbox';
import EmailComposer from './components/email/EmailComposer';
import MainChat from './components/chat/MainChat';
import AwardReview from './components/awards/AwardReview';
import BriefingChat from './components/layout/BriefingChat';
import { registerPushNotifications } from './hooks/usePushNotifications';
import { loadFirmIdentity } from './utils/firmIdentity';
import Calendar from './components/calendar/Calendar';
import Accounting from './components/accounting/Accounting';
import InvoiceModal from './components/accounting/InvoiceModal';
import Contacts from './components/shared/Contacts';
import Leads from './components/shared/Leads';
import SOC from './components/soc/SOC';
import DisputeAgreement from './components/dispute/DisputeAgreement';
import DisputeResolution from './components/projects/DisputeResolution';
import PartyWallLeadQuote from './components/shared/PartyWallLeadQuote';
import NotepadOverlay from './components/shared/NotepadOverlay';
import DebugPayloadViewer from './components/shared/DebugPayloadViewer';
import QuickRefOverlay from './components/shared/QuickRefOverlay';

function StubView({ icon, title, subtitle }) {
  return (
    <div className="empty" style={{ padding: '60px 20px' }}>
      <div className="empty-icon">{icon}</div>
      <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>{title}</div>
      <div style={{ fontSize: 12.5, color: 'var(--text3)' }}>{subtitle || 'Coming soon'}</div>
    </div>
  );
}


class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(e) { return { error: e }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, margin: 16, background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 12, fontFamily: 'monospace', fontSize: 12 }}>
          <strong style={{ color: '#ef4444' }}>Error — screenshot this and report:</strong>
          <pre style={{ color: '#7f1d1d', whiteSpace: 'pre-wrap', marginTop: 8 }}>{this.state.error.message}\n\n{this.state.error.stack}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}
export default function App() {
  const { state, dispatch } = useApp();
  const { currentUser, settings } = state;
  const { loadProjects, setCurrentProject, clearCurrentProject } = useProjects();
  // Fixed 2026-08-17: loadEmails itself is no longer called from here
  // (see the removed call in the login effect below) — only
  // loadMoreEmails (pagination) and the loading-state flags are
  // actually used in this file now.
  const { loadMoreEmails, loadingMore, hasMoreEmails } = useEmails();
  const { invoices, createInvoice } = useInvoices();

  const [authChecked, setAuthChecked]       = useState(false);
  const getInitialView = () => {
    try {
      return sessionStorage.getItem('ely_current_view') || 'dashboard';
    } catch {
      return 'dashboard';
    }
  };

  const getInitialProjectId = () => {
    try {
      return sessionStorage.getItem('ely_current_project_id') || '';
    } catch {
      return '';
    }
  };

  const getInitialPreviousView = () => {
    try {
      const stored = sessionStorage.getItem('ely_previous_view');
      return stored && stored !== 'chat' ? stored : 'dashboard';
    } catch {
      return 'dashboard';
    }
  };

  const getInitialPreviousProjectId = () => {
    try {
      return sessionStorage.getItem('ely_previous_project_id') || '';
    } catch {
      return '';
    }
  };

  const [currentView, setCurrentView]       = useState(getInitialView);
  const [inboxResetKey, setInboxResetKey] = useState(0);
  const [previousView, setPreviousView]     = useState(getInitialPreviousView);
  const [projectView, setProjectView]       = useState(null);
  const [pendingProjectId, setPendingProjectId] = useState(getInitialProjectId);
  const [previousProjectId, setPreviousProjectId] = useState(getInitialPreviousProjectId);
  const [sidebarOpen, setSidebarOpen]       = useState(false);
  // Fixed 2026-09-11, real, confirmed bug reported live: "it always
  // opens scrolled down slightly." Traced directly in the CSS —
  // .main (not the window) is the actual scrollable container here,
  // with its own overflow-y: auto, while the outer wrappers all have
  // overflow: hidden. The window itself never scrolls at all, so
  // every existing window.scrollTo(0, 0) call on navigation was
  // resetting something that was never scrolled in the first place,
  // while the real scroll position — inside .main — was never
  // touched. This ref, and the helper below, reset the actual
  // scrollable element instead.
  const mainScrollRef = useRef(null);
  // Fixed 2026-09-12, real, confirmed bug found while investigating a
  // live report ("notification opens the app but just goes to the
  // dashboard"): the deep-link handler below used
  // useApp.getState?.() to read the projects list, which does
  // nothing at all — useApp is a React Context hook here, not a
  // store with a static getState() method, so this silently always
  // returned undefined and the project was never found. This ref
  // always holds the current projects list without the stale-closure
  // problem a plain setTimeout reading `state` directly would have.
  const projectsRef = useRef([]);
  useEffect(() => { projectsRef.current = state.projects || []; }, [state.projects]);
  const resetMainScroll = useCallback(() => {
    if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0;
    window.scrollTo(0, 0);
  }, []);
  const [composerOpts, setComposerOpts]     = useState(null);
  // Added 2026-08-28: holds Inbox.jsx's own overlay-close function
  // when one of its internal overlays (reply, Draft with Nora) is
  // open — see Inbox.jsx's onOverlayChange for the full reasoning.
  const [inboxOverlayClose, setInboxOverlayClose] = useState(null);
  // Added 2026-09-03, on request: hide the top bar's own 'Ask Nora'
  // button whenever the user is already inside a Nora chat surface
  // (Project Chat's own tab, or Draft with Nora, covered separately
  // via isOverlayOpen) — reported as redundant clutter, squashing
  // the top bar, since a second way to open the same kind of chat is
  // already right there.
  const [projectActiveTab, setProjectActiveTab] = useState(null);
  const [invoiceProject, setInvoiceProject] = useState(null);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showNotepad, setShowNotepad]        = useState(false);
  const [showQuickRef, setShowQuickRef]      = useState(false);
  const [socProjectId, setSocProjectId]     = useState(null);
  const [socDefaultAOIndex, setSocDefaultAOIndex] = useState(null);
  const [disputeProjectId, setDisputeProjectId] = useState(null);

  const nextInvoiceNumber = settings?.next_invoice_number
    || (invoices?.length > 0
      ? Math.max(...invoices.map(i => parseInt(i.invoice_number, 10) || 0)) + 1
      : 1601);

  const currentUserIdRef = useRef(null);
  useEffect(() => { currentUserIdRef.current = state.currentUser?.id || null; }, [state.currentUser]);

  useEffect(() => {
    if (!sb) { setAuthChecked(true); return; }
    // The splash screen waits for this check. If it never answers (a phone that has just woken up, a stale sign-in that is
    // being refreshed, a dropped connection) or fails, the app used to sit on the splash screen for ever. It now gives up
    // after 8 seconds and carries on; if the sign-in does arrive later, onAuthStateChange below still signs the user in.
    const giveUp = setTimeout(() => setAuthChecked(true), 8000);
    sb.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) dispatch({ type: 'SET_USER', payload: session.user });
    }).catch(() => {}).finally(() => { clearTimeout(giveUp); setAuthChecked(true); });
    // Fixed 2026-09-17, real, confirmed bug — this was the actual
    // cause of navigating between screens (e.g. Inbox -> Invoicing ->
    // Inbox) appearing to wipe and reload everything, not just email:
    // Supabase's onAuthStateChange fires for far more than a real
    // login — TOKEN_REFRESHED (a routine background refresh, roughly
    // hourly, also on tab focus/reconnect), USER_UPDATED, and others
    // all carry a session and were treated identically to a genuine
    // sign-in. SET_USER's reducer case unconditionally resets emails,
    // leads, projects and emailsLoadedAt to empty — correct behavior
    // for an actual account switch, wrong for "the same person's
    // token quietly refreshed in the background." Now only dispatches
    // when the user has genuinely changed (or on the very first
    // dispatch, when there's nothing yet to preserve anyway). Reads
    // the latest known user from a ref (kept in sync above) rather
    // than depending on state.currentUser directly, so this listener
    // doesn't need to resubscribe every time the user changes.
    const { data: { subscription } } = sb.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        if (session.user.id !== currentUserIdRef.current) {
          dispatch({ type: 'SET_USER', payload: session.user });
        }
      } else if (event === 'SIGNED_OUT') {
        dispatch({ type: 'SET_USER', payload: null });
      }
    });
    return () => { clearTimeout(giveUp); subscription.unsubscribe(); };
  }, [dispatch]);

  useEffect(() => {
    if (currentUser) {
      loadFirmIdentity(); // this subscriber's own surveyor name and firm, for documents and sign-offs
      loadProjects();
      // Fixed 2026-08-17: real, confirmed bug — this fired a
      // completely separate, older, simpler loadEmails (from
      // useEmails.js: flat 'fetch 300, replace everything', no cache
      // awareness) at the same time Inbox.jsx runs its own newer,
      // proper cache-and-incremental system. Both wrote to the same
      // shared state independently, racing each other with no
      // coordination — whichever finished last won, which is exactly
      // what caused 'sometimes shows old cached content, sometimes
      // briefly blank, sometimes correct' on refresh. Inbox.jsx's own
      // system already handles the initial load properly (including
      // showing cached data instantly); this duplicate call is
      // removed, not replaced.

      // Register push notifications after login (deferred so it doesn't block)
      setTimeout(() => registerPushNotifications(currentUser.email), 3000);

      // Handle Google OAuth callback
      const params = new URLSearchParams(window.location.search);
      const authProvider = params.get('auth');
      
      if (authProvider === 'google') {
        const status = params.get('status');
        if (status === 'success') {
          // Tokens are already stored server-side by google-callback.js
          // Just need to reload integrations
          console.log('Google OAuth successful, tokens stored');
        } else {
          console.error('OAuth error:', params.get('error'), params.get('description'));
        }
        // Clean up URL
        window.history.replaceState({}, '', window.location.pathname);
      }

      // Handle deep link: ?project=PROJECT_ID (from push notification tap)
      const deepProjectId = params.get('project');
      const deepEmailId = params.get('email');

      if (deepProjectId || deepEmailId) {
        window.history.replaceState({}, '', window.location.pathname);

        if (deepProjectId) {
          // Fixed 2026-09-12: poll for the project rather than a
          // single fixed-delay attempt — projects load asynchronously
          // right after login, and a fixed 1.5s guess could still
          // fire before they're ready on a slower connection. Reads
          // projectsRef.current fresh on every attempt (see above),
          // not a stale value captured when this effect first ran.
          let attempts = 0;
          const tryOpenDeepProject = () => {
            attempts += 1;
            const proj = projectsRef.current.find(p => p.id === deepProjectId);
            if (proj) {
              dispatch({ type: 'SET_CURRENT_PROJECT', payload: proj });
              setCurrentView('projects');
              resetMainScroll();
            } else if (attempts < 15) {
              setTimeout(tryOpenDeepProject, 400);
            } else {
              console.warn('[deep link] project not found after retrying:', deepProjectId);
            }
          };
          setTimeout(tryOpenDeepProject, 400);
        }

        if (deepEmailId) {
          // Navigate to inbox and highlight the email
          setTimeout(() => {
            dispatch({ type: 'SET_SELECTED_EMAIL_ID', payload: deepEmailId });
            setCurrentView('inbox');
            resetMainScroll();
          }, 1500);
        }
      }
      // Load leads into global state for dashboard
      sb.from('leads').select('*').order('created_at', { ascending: false }).then(({ data }) => {
        if (data) dispatch({ type: 'SET_LEADS', payload: data });
      });
    }
  }, [currentUser?.id]);

  useEffect(() => {
    try {
      sessionStorage.setItem('ely_current_view', currentView || 'dashboard');
    } catch {}
  }, [currentView]);

  useEffect(() => {
    if (!pendingProjectId || !state.projects?.length) return;

    const restoredProject = state.projects.find(p => String(p.id) === String(pendingProjectId));

    if (restoredProject) {
      setProjectView(restoredProject);
      setCurrentProject(restoredProject);
      setCurrentView('projects');
      setPendingProjectId('');
    }
  }, [pendingProjectId, state.projects, setCurrentProject]);

  const rememberPreviousLocation = useCallback(() => {
    const safePreviousView = currentView && currentView !== 'chat'
      ? currentView
      : previousView || 'dashboard';

    const safePreviousProjectId =
      projectView && projectView !== 'new' && projectView !== 'list'
        ? projectView.id
        : pendingProjectId || previousProjectId || '';

    setPreviousView(safePreviousView);
    setPreviousProjectId(safePreviousProjectId || '');

    try {
      sessionStorage.setItem('ely_previous_view', safePreviousView);

      if (safePreviousProjectId) {
        sessionStorage.setItem('ely_previous_project_id', safePreviousProjectId);
      } else {
        sessionStorage.removeItem('ely_previous_project_id');
      }
    } catch {}
  }, [currentView, previousView, projectView, pendingProjectId, previousProjectId]);

  const handleNavigate = useCallback((view) => {
    // Fixed 2026-08-28, real, confirmed root cause, reported live:
    // 'burger menu doesn't work' once a composer/reply is open. It
    // was never actually broken — handleNavigate genuinely does
    // change currentView every time. The composer just never closes
    // when navigating away, since it renders independently based on
    // composerOpts, not currentView — so it stayed visually on top
    // of whatever view was navigated to, making it look like nothing
    // happened. This is also the direct fix for 'no way to close
    // reply/reply all and go back to inbox' — the burger menu is
    // meant to be exactly that fallback, per the existing sidebar
    // z-index comment, but couldn't be while this stayed open.
    setComposerOpts(null);

    if (view === 'chat') {
      rememberPreviousLocation();
      setCurrentView('chat');
      setSidebarOpen(false);

      try {
        sessionStorage.setItem('ely_current_view', 'chat');
      } catch {}

      return;
    }

    // Re-clicking "Inbox" while already on Inbox is otherwise a no-op (state
    // doesn't change, so the component never resets) — this leaves an open
    // email/reply stuck on screen with no way back except a full refresh.
    // Bumping inboxResetKey lets Inbox.jsx detect "navigated back to me" and
    // clear its own selected-email state without losing the loaded list.
    if (view === 'inbox' && currentView === 'inbox') {
      setInboxResetKey(k => k + 1);
      setSidebarOpen(false);
      return;
    }

    setCurrentView(view);
    setProjectView(null);
    setPendingProjectId('');
    clearCurrentProject();
    setSidebarOpen(false);
    resetMainScroll();

    try {
      sessionStorage.setItem('ely_current_view', view);
      sessionStorage.removeItem('ely_current_project_id');
    } catch {}
  }, [clearCurrentProject, rememberPreviousLocation, currentView, resetMainScroll]);

  const handleOpenProject = useCallback((project) => {
    if (project === 'new') {
      setCurrentView('projects');
      setProjectView('new');
      setPendingProjectId('');

      try {
        sessionStorage.setItem('ely_current_view', 'projects');
        sessionStorage.removeItem('ely_current_project_id');
      } catch {}
    } else {
      setCurrentProject(project);
      setProjectView(project);
      setCurrentView('projects');
      setPendingProjectId('');
      resetMainScroll();

      try {
        sessionStorage.setItem('ely_current_view', 'projects');
        sessionStorage.setItem('ely_current_project_id', project.id);
      } catch {}
    }
  }, [setCurrentProject, resetMainScroll]);

  const openComposer = useCallback((opts) => {
    if (opts?.body && typeof opts.body === 'string' && !opts.body.trim().startsWith('<')) {
      // Convert plain text to HTML paragraphs — centralised fix for all composer paths
      opts = {
        ...opts,
        body: toHtml(opts.body, { gap: null }),
      };
    }
    setComposerOpts(opts || { mode: 'compose' });
  }, []);

  const closeComposer = useCallback(() => {
    setComposerOpts(null);
  }, []);

  const handleRaiseInvoice = useCallback((projectData = null) => {
    if (projectData) {
      setInvoiceProject(projectData);
      setShowInvoiceModal(true);
      return;
    }

    setInvoiceProject(null);
    setCurrentView('accounting');
    setProjectView(null);
    setPendingProjectId('');

    try {
      sessionStorage.setItem('ely_current_view', 'accounting');
      sessionStorage.removeItem('ely_current_project_id');
    } catch {}
  }, []);

  const closeInvoiceModal = useCallback(() => {
    setShowInvoiceModal(false);
    setInvoiceProject(null);
  }, []);

  const handleSaveProjectInvoice = useCallback(async (data) => {
    await createInvoice(data);
  }, [createInvoice]);

  const handleOpenSOC = useCallback((project = null) => {
    setSocProjectId(project?.id || null);

    // If opened from a specific AO card, find that AO's index in the project's aos array
    const targetAO = project?.selectedAO || project?.selected_ao || project?.soc_target_ao || null;
    if (targetAO && Array.isArray(project?.aos) && project.aos.length > 1) {
      const idx = project.aos.findIndex(ao =>
        (ao.id && ao.id === targetAO.id) ||
        (ao.num && ao.num === targetAO.num) ||
        (ao.premise && ao.premise === targetAO.premise)
      );
      setSocDefaultAOIndex(idx >= 0 ? String(idx) : null);
    } else {
      setSocDefaultAOIndex(null);
    }

    // SOC lives within the project — set projectView to 'soc' so back returns to project
    setProjectView('soc');
    setCurrentView('projects');

    try {
      sessionStorage.setItem('ely_current_view', 'projects');
    } catch {}
  }, []);

  const handleOpenDisputeAgreement = useCallback((project = null) => {
    setDisputeProjectId(project?.id || null);
    setCurrentView('dispute');
    setProjectView(null);
    setPendingProjectId('');
    clearCurrentProject();
    try {
      sessionStorage.setItem('ely_current_view', 'dispute');
      sessionStorage.removeItem('ely_current_project_id');
    } catch {}
  }, [clearCurrentProject]);

  const handleCloseMainChat = useCallback(() => {
    const targetView = previousView && previousView !== 'chat'
      ? previousView
      : 'dashboard';

    setCurrentView(targetView);
    setSidebarOpen(false);

    if (targetView === 'projects' && previousProjectId) {
      const restoredProject = state.projects?.find(
        p => String(p.id) === String(previousProjectId)
      );

      if (restoredProject) {
        setProjectView(restoredProject);
        setCurrentProject(restoredProject);
        setPendingProjectId('');
      } else {
        setProjectView(null);
        setPendingProjectId(previousProjectId);
      }

      try {
        sessionStorage.setItem('ely_current_view', 'projects');
        sessionStorage.setItem('ely_current_project_id', previousProjectId);
      } catch {}

      return;
    }

    setProjectView(null);
    setPendingProjectId('');
    clearCurrentProject();

    try {
      sessionStorage.setItem('ely_current_view', targetView);
      sessionStorage.removeItem('ely_current_project_id');
    } catch {}
  }, [previousView, previousProjectId, state.projects, setCurrentProject, clearCurrentProject]);

  const [splashDone, setSplashDone] = useState(false);
  // Front page only for people who have never signed in on this device.
  useEffect(() => { if (currentUser) markHasAccount(); }, [currentUser]);
  const [entryChoice, setEntryChoice] = useState(() => {
    try { return localStorage.getItem('nora_has_account') ? 'login' : null; } catch { return null; }
  });

  if (!authChecked || !splashDone) {
    return <SplashScreen onDone={() => setSplashDone(true)} />;
  }

  if (!currentUser) {
    if (!entryChoice) return <LandingPage onSignIn={() => setEntryChoice('login')} onSignUp={() => setEntryChoice('signup')} />;
    return <LoginScreen initialMode={entryChoice} onLogin={(user) => dispatch({ type: 'SET_USER', payload: user })} />;
  }

  const renderContent = () => {
    if (currentView === 'projects' && projectView === 'soc') {
      return (
        <SOC
          onOpenComposer={openComposer}
          defaultProjectId={socProjectId}
          defaultAOIndex={socDefaultAOIndex}
          key={`${socProjectId}-${socDefaultAOIndex}`}
          onBack={() => {
            // Return to the project detail — reload the project
            setPendingProjectId(socProjectId);
            setProjectView(null);
            try {
              sessionStorage.setItem('ely_current_view', 'projects');
              if (socProjectId) sessionStorage.setItem('ely_current_project_id', socProjectId);
            } catch {}
          }}
        />
      );
    }

    if (currentView === 'projects' && projectView && projectView !== 'list' && projectView !== 'new') {
      const onBack = () => {
        setProjectView(null);
        setPendingProjectId('');
        setProjectActiveTab(null);
        clearCurrentProject();
        try {
          sessionStorage.setItem('ely_current_view', 'projects');
          sessionStorage.removeItem('ely_current_project_id');
        } catch {}
      };

      // PM / Construction projects get their own detail view
      if (projectView.project_type === 'construction' || projectView.project_type === 'pm') {
        return (
          <PMProjectDetail
            project={projectView}
            onBack={onBack}
            onOpenComposer={openComposer}
          />
        );
      }

      // Added 2026-08-21, on request: party wall leads don't get the
      // full notice/AO workflow — just the fee entry screen, matching
      // the confirmed mockup. PM leads deliberately aren't handled
      // here — PMProjectDetail's own scope-of-works/quote system
      // already works correctly for a lead, no separate view needed.
      if (projectView.stage === 'lead' && (!projectView.project_type || projectView.project_type === 'party_wall')) {
        return (
          <ErrorBoundary key={projectView?.id}>
            <PartyWallLeadQuote
              project={projectView}
              onBack={onBack}
              onProjectUpdated={(patch) => setProjectView(prev => ({ ...prev, ...patch }))}
              onAccept={async () => {
                if (!window.confirm('Accept this quote and make it a live party wall job?')) return;
                await sb.from('projects').update({ stage: 'live' }).eq('id', projectView.id);
                // 2026-10-16: accepting used to only flip the stage, so a lead that
                // never had a OneDrive folder stayed without one (attachments could
                // not be saved). Create it now if it is missing - same call the
                // lead details screen uses; failure is reported, never blocks.
                let folderNote = '';
                try {
                  const { uuid, storage, folderColumn } = await getUserStorageInfo();
                  const urlColumn = storage === 'googledrive' ? 'google_drive_folder_url' : 'onedrive_folder_url';
                  if (!projectView[folderColumn]) {
                    const userEmail = await getCurrentUserEmail();
                    if (!projectView.bo_premise_address) {
                      folderNote = '\n\nNo folder was created because the job has no address yet. Add the address and Nora will create it.';
                    } else {
                      const r = await fetch(storage === 'googledrive' ? '/api/create-google-drive-folder' : '/api/onedrive-folder', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ user_id: storage === 'googledrive' ? uuid : userEmail, action: 'create_project_folder', project_address: projectView.bo_premise_address }),
                      });
                      const f = await r.json().catch(() => ({}));
                      if (f.success && f.folder_id) {
                        await sb.from('projects').update({ [folderColumn]: f.folder_id, [urlColumn]: f.web_url || null }).eq('id', projectView.id);
                        folderNote = '\n\nFolder created: ' + (f.folder_name || projectView.bo_premise_address);
                      } else folderNote = '\n\nThe folder could not be created (' + (f.error || 'unknown reason') + ').';
                    }
                  }
                } catch (e) { folderNote = '\n\nThe folder could not be created (' + (e.message || 'error') + ').'; }
                if (folderNote) alert('Job is now live.' + folderNote);
                onBack();
              }}
            />
          </ErrorBoundary>
        );
      }

      // Fixed 2026-08-14, on request: standalone Dispute projects
      // render the dispute-resolution workspace directly, not the
      // normal party wall/construction ProjectDetail — this is the
      // one and only place DisputeResolution.jsx now gets rendered
      // from; previously it was only ever imported by
      // PMProjectDetailEnhanced.jsx, which itself was never rendered
      // anywhere, making the whole workspace unreachable.
      if (projectView?.project_type === 'dispute') {
        return (
          <ErrorBoundary key={projectView?.id}>
            <DisputeResolution project={projectView} onBack={onBack} onRaiseInvoice={handleRaiseInvoice} />
          </ErrorBoundary>
        );
      }

      return (
        <ErrorBoundary key={projectView?.id}>
          <ProjectDetail
            project={projectView}
            onBack={onBack}
            onOpenComposer={openComposer}
            onRaiseInvoice={handleRaiseInvoice}
            onOpenSOC={handleOpenSOC}
            onOpenDisputeAgreement={handleOpenDisputeAgreement}
            onActiveTabChange={setProjectActiveTab}
            onEmailOverlayChange={(isOpen, closeFn) => setInboxOverlayClose(isOpen ? () => closeFn : null)}
          />
        </ErrorBoundary>
      );
    }

    if (currentView === 'projects' && pendingProjectId && !projectView) {
      return (
        <div style={{ padding: 40, color: 'var(--text3)', fontSize: 13 }}>
          Loading project…
        </div>
      );
    }

    switch (currentView) {
      case 'dashboard':
        return <Dashboard onNavigate={handleNavigate} onOpenProject={handleOpenProject} />;
      case 'briefing':
        return <BriefingChat onBack={() => handleNavigate('dashboard')} onOpenProject={handleOpenProject} onOpenComposer={(opts) => { setComposerOpts(opts); }} />;
      case 'projects':
        return <ProjectList onOpenProject={handleOpenProject} />;
      case 'inbox':
        return <Inbox onOpenComposer={openComposer} onOpenProject={(projectId) => { const project = (state.projects || []).find(p => String(p.id) === String(projectId)); if (project) handleOpenProject(project); else { setPendingProjectId(projectId); handleNavigate('projects'); } }} onNavigate={handleNavigate} resetKey={inboxResetKey} onLoadMore={loadMoreEmails} loadingMore={loadingMore} hasMore={hasMoreEmails} onOverlayChange={(isOpen, closeFn) => setInboxOverlayClose(isOpen ? () => closeFn : null)} />;
      case 'chat':
        return <MainChat onOpenComposer={openComposer} onClose={handleCloseMainChat} />;
      case 'awards':
        return <AwardReview />;
      case 'settings':
        return <Settings onNavigate={handleNavigate} />;
      case 'admin':
        return <AdminUsers />;
      case 'help':
        return <HelpTickets fromView={previousView || ''} />;
      case 'calendar':
        return <Calendar onOpenProject={handleOpenProject} />;
      case 'accounting':
        return (
          <Accounting
            projects={state.projects || []}
            settings={settings || {}}
            onOpenComposer={(opts) => { setComposerOpts(opts); }}
          />
        );
      case 'soc':
        return (
          <SOC
            onOpenComposer={openComposer}
            defaultProjectId={socProjectId}
            defaultAOIndex={socDefaultAOIndex}
            key={`${socProjectId}-${socDefaultAOIndex}`}
          />
        );
      case 'dispute':
        return (
          <DisputeAgreement
            onOpenComposer={openComposer}
            defaultProjectId={disputeProjectId}
            key={disputeProjectId}
          />
        );
      case 'leads':
        return <Leads onOpenProject={handleOpenProject} />;
      case 'contacts':
        return <Contacts />;
      case 'notices':
        return <StubView icon="📋" title="Notices" subtitle="Coming soon" />;
      default:
        return <Dashboard onNavigate={handleNavigate} onOpenProject={handleOpenProject} />;
    }
  };

  const appBody = currentView === 'chat' ? (
    <>
      <MainChat onOpenComposer={openComposer} onClose={handleCloseMainChat} />
      {composerOpts && (
        <EmailComposer
          opts={composerOpts}
          onClose={closeComposer}
          onSent={closeComposer}
        />
      )}
      {showInvoiceModal && (
        <InvoiceModal
          initialData={invoiceProject || {}}
          nextNumber={nextInvoiceNumber}
          settings={settings || {}}
          projects={state.projects || []}
          onSave={handleSaveProjectInvoice}
          onEmail={(opts) => {
            setComposerOpts({
              mode: 'compose',
              ...opts,
            });
          }}
          onClose={closeInvoiceModal}
        />
      )}
    </>
  ) : (
    <div className="app">
      <TopBar
        currentView={currentView}
        onMenuToggle={() => setSidebarOpen(v => !v)}
        onNavigate={handleNavigate}
        onOpenNotepad={() => setShowNotepad(true)}
        onOpenQuickRef={() => setShowQuickRef(true)}
        isOverlayOpen={!!composerOpts || !!inboxOverlayClose || showQuickRef}
        onCloseOverlay={() => {
          setComposerOpts(null);
          if (inboxOverlayClose) inboxOverlayClose();
          // Fixed 2026-09-03, real, confirmed bug reported live: the
          // search overlay's own close button became unreachable
          // once its own z-index was raised earlier today — this
          // guarantees a working way out regardless, via the same
          // top-bar mechanism already proven reliable for the
          // composer.
          setShowQuickRef(false);
        }}
        hideAskNora={currentView === 'projects' && projectActiveTab === 'chat'}
      />

      <div className="app-body">
        <div className={`sidebar-overlay${sidebarOpen ? ' open' : ''}`} onClick={() => setSidebarOpen(false)} />
        <div className={`sidebar${sidebarOpen ? ' open' : ''}`} style={{ width: 216, minWidth: 216, background: 'var(--bg2)', borderRight: '1px solid var(--border)', display: 'flex', flexDirection: 'column', zIndex: 500, overflowY: 'auto', transition: 'transform 0.3s' }}>
          <Sidebar currentView={currentView} onNavigate={handleNavigate} onRaiseInvoice={() => handleRaiseInvoice(null)} onClose={() => setSidebarOpen(false)} />
        </div>
        <div className="main" ref={mainScrollRef}>
          <div className="content">
            {renderContent()}
          </div>
        </div>
      </div>

      {composerOpts && (
        <EmailComposer
          opts={composerOpts}
          onClose={closeComposer}
          onSent={closeComposer}
        />
      )}

      {showInvoiceModal && (
        <InvoiceModal
          initialData={invoiceProject || {}}
          nextNumber={nextInvoiceNumber}
          settings={settings || {}}
          projects={state.projects || []}
          onSave={handleSaveProjectInvoice}
          onEmail={(opts) => {
            setComposerOpts({
              mode: 'compose',
              ...opts,
            });
          }}
          onClose={closeInvoiceModal}
        />
      )}

    </div>
  );

  return (
    <>
      {appBody}
      <UpgradePrompt />
      {isSupportMode ? null : <SupportAccessPrompt />}
      {showNotepad && (
        <NotepadOverlay
          onClose={() => setShowNotepad(false)}
          onOpenEmail={(emailId) => {
            // Reuses the same deep-link mechanism already proven to
            // work for push notifications — dispatch the target id,
            // Inbox.jsx's own effect picks it up and fetches that
            // specific email directly.
            dispatch({ type: 'SET_SELECTED_EMAIL_ID', payload: emailId });
            setCurrentView('inbox');
            setShowNotepad(false);
          }}
          onOpenProject={(projectId) => {
            const proj = (state.projects || []).find(p => p.id === projectId);
            if (proj) dispatch({ type: 'SET_CURRENT_PROJECT', payload: proj });
            setCurrentView('projects');
            setShowNotepad(false);
          }}
        />
      )}
      {showQuickRef && <QuickRefOverlay onClose={() => setShowQuickRef(false)} onOpenComposer={openComposer} />}
    </>
  );
}



