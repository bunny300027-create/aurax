import React, { Suspense, lazy, useEffect, useState } from 'react';
import { ViewState, Event, Registration } from './types';
import { INITIAL_EVENTS } from './constants';
import Navbar from './components/Navbar';
import HomeView from './components/HomeView';
import ScheduleView from './components/ScheduleView';
import EventsView from './components/EventsView';
import RegistrationForm from './components/RegistrationForm';
import {
  loginWithEmailPassword,
  logoutAdmin,
  observeAdminAuthState,
  sendAdminVerificationEmail
} from './firebaseAuth';
import {
  createRegistration,
  deleteRegistration as deleteRegistrationInStore,
  fetchEvents,
  fetchRegistrations,
  isFirebaseEnabled,
  subscribeEvents,
  subscribeRegistrations,
  updateEvent as updateEventInStore,
  updateRegistration as updateRegistrationInStore
} from './firebaseStore';

const AdminView = lazy(() => import('./components/AdminView'));
const AdminLogin = lazy(() => import('./components/AdminLogin'));

const App: React.FC = () => {
  const [view, setView] = useState<ViewState>('HOME');
  const [events, setEvents] = useState<Event[]>(INITIAL_EVENTS);
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const firebaseEnabled = isFirebaseEnabled();

  const showAdminLogin =
    new URLSearchParams(window.location.search).get('page') === 'admin-login';

  // Keep admin auth state synced with Firebase Authentication + custom admin claim.
  useEffect(() => {
    const unsubscribe = observeAdminAuthState(({ isAdmin }) => {
      setIsAdminAuthenticated(isAdmin);
      setIsAuthReady(true);
    });

    return unsubscribe;
  }, []);

  // Route handling for admin pages.
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const page = urlParams.get('page');

    if (page === 'admin' || page === 'admin-login') {
      if (isAdminAuthenticated) {
        setView('ADMIN');
        if (page === 'admin-login') {
          window.history.replaceState({}, '', '/?page=admin');
        }
      } else if (isAuthReady && page === 'admin') {
        window.location.href = '/?page=admin-login';
      }
    }
  }, [isAdminAuthenticated, isAuthReady]);

  // Ensure we start at the top when navigating between views
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [view]);

  useEffect(() => {
    let isCancelled = false;

    const loadLocalData = () => {
      try {
        const savedRegs = localStorage.getItem('aurax_registrations');
        if (savedRegs && !isCancelled) {
          setRegistrations(JSON.parse(savedRegs));
        }
      } catch (error) {
        console.error('Failed to parse registrations from localStorage:', error);
      }

      try {
        const savedEvents = localStorage.getItem('aurax_events');
        if (savedEvents && !isCancelled) {
          setEvents(JSON.parse(savedEvents));
        }
      } catch (error) {
        console.error('Failed to parse events from localStorage:', error);
      }
    };

    loadLocalData();

    if (!firebaseEnabled) {
      return () => {
        isCancelled = true;
      };
    }

    const eventsUnsubscribe = subscribeEvents(
      INITIAL_EVENTS,
      (remoteEvents) => {
        if (!isCancelled) {
          setEvents(remoteEvents);
        }
      },
      (error) => {
        console.error('Live events subscription failed:', error);
      }
    );

    let registrationsUnsubscribe = () => undefined;

    if (isAdminAuthenticated) {
      registrationsUnsubscribe = subscribeRegistrations(
        (remoteRegistrations) => {
          if (!isCancelled) {
            setRegistrations(remoteRegistrations);
          }
        },
        (error) => {
          console.error('Live registrations subscription failed:', error);
        }
      );
    }

    return () => {
      isCancelled = true;
      eventsUnsubscribe();
      registrationsUnsubscribe();
    };
  }, [firebaseEnabled, isAdminAuthenticated]);

  useEffect(() => {
    localStorage.setItem('aurax_registrations', JSON.stringify(registrations));
  }, [registrations]);

  useEffect(() => {
    localStorage.setItem('aurax_events', JSON.stringify(events));
  }, [events]);

  useEffect(() => {
    if (!selectedEvent) return;

    const latestSelectedEvent = events.find((event) => event.id === selectedEvent.id);
    if (!latestSelectedEvent) return;

    if (latestSelectedEvent !== selectedEvent) {
      setSelectedEvent(latestSelectedEvent);
    }

    if (view === 'REGISTRATION' && latestSelectedEvent.status === 'CLOSED') {
      alert(`${latestSelectedEvent.name} is currently offline. Registration is closed.`);
      setView('EVENTS');
    }
  }, [events, selectedEvent, view]);

  const handleRegisterClick = (event: Event) => {
    if (event.status === 'CLOSED') {
      alert(`${event.name} is currently offline. Registration is closed.`);
      return;
    }

    setSelectedEvent(event);
    setView('REGISTRATION');
  };

  const handleRegistrationSubmit = async (reg: Registration) => {
    try {
      const latestEvent = events.find((event) => event.id === reg.eventId);

      if (!latestEvent) {
        throw new Error('This event is no longer available.');
      }

      if (latestEvent.status === 'CLOSED') {
        throw new Error(`${latestEvent.name} is currently offline. Registration is closed.`);
      }

      if (firebaseEnabled) {
        const firebaseId = await createRegistration(reg);
        setRegistrations((prev) => [{ ...reg, id: firebaseId }, ...prev]);
      } else {
        setRegistrations((prev) => [{ ...reg }, ...prev]);
      }

      alert('Registration Confirmed! Welcome to AURAX-2026.');
    } catch (error) {
      console.error('Registration failed:', error);
      if (error instanceof Error) {
        alert(error.message);
      } else {
        alert('Registration failed. Please try again.');
      }
    }
  };

  const handleUpdateRegistration = async (updatedReg: Registration) => {
    const previousRegistrations = registrations;
    setRegistrations((prev) =>
      prev.map((registration) =>
        registration.id === updatedReg.id ? updatedReg : registration
      )
    );

    if (!firebaseEnabled) return;

    try {
      await updateRegistrationInStore(updatedReg);
    } catch (error) {
      console.error('Failed to update registration in Firebase:', error);
      setRegistrations(previousRegistrations);
      alert('Failed to sync registration update to Firebase.');
    }
  };

  const handleUpdateEvent = async (updatedEvent: Event) => {
    const previousEvents = events;
    setEvents((prev) =>
      prev.map((event) => (event.id === updatedEvent.id ? updatedEvent : event))
    );

    if (!firebaseEnabled) return;

    try {
      await updateEventInStore(updatedEvent);
    } catch (error) {
      console.error('Failed to update event in Firebase:', error);
      setEvents(previousEvents);
      if (error instanceof Error) {
        alert(`Failed to sync event update to Firebase: ${error.message}`);
      } else {
        alert('Failed to sync event update to Firebase.');
      }
    }
  };

  const handleDeleteRegistration = async (id: string) => {
    if (
      !window.confirm(
        'Are you sure you want to delete this registration? This cannot be undone.'
      )
    ) {
      return;
    }

    const previousRegistrations = registrations;
    setRegistrations((prev) =>
      prev.filter((registration) => registration.id !== id)
    );

    if (!firebaseEnabled) return;

    try {
      await deleteRegistrationInStore(id);
    } catch (error) {
      console.error('Failed to delete registration from Firebase:', error);
      setRegistrations(previousRegistrations);
      alert('Failed to delete registration from Firebase.');
    }
  };

  const handleRefreshAdminData = async () => {
    try {
      if (firebaseEnabled) {
        const [remoteEvents, remoteRegistrations] = await Promise.all([
          fetchEvents(INITIAL_EVENTS),
          fetchRegistrations()
        ]);
        setEvents(remoteEvents);
        setRegistrations(remoteRegistrations);
        return;
      }

      const savedRegs = localStorage.getItem('aurax_registrations');
      const savedEvents = localStorage.getItem('aurax_events');
      setRegistrations(savedRegs ? JSON.parse(savedRegs) : []);
      setEvents(savedEvents ? JSON.parse(savedEvents) : INITIAL_EVENTS);
    } catch (error) {
      console.error('Failed to refresh admin data:', error);
      throw error;
    }
  };

  const handleAdminLogout = async () => {
    try {
      await logoutAdmin();
      setIsAdminAuthenticated(false);
      setView('HOME');
      window.location.href = '/?page=admin-login';
    } catch (error) {
      console.error('Failed to logout admin:', error);
      alert('Failed to logout. Please try again.');
    }
  };

  // Redirect unauthenticated users trying to access admin view
  useEffect(() => {
    if (isAuthReady && view === 'ADMIN' && !isAdminAuthenticated) {
      window.location.href = '/?page=admin-login';
    }
  }, [view, isAdminAuthenticated, isAuthReady]);

  if (showAdminLogin && !isAdminAuthenticated) {
    return (
      <Suspense
        fallback={<div className="min-h-screen flex items-center justify-center text-zinc-400">Loading admin login...</div>}
      >
        <AdminLogin
          onLogin={async (email, pwd) => {
            try {
              await loginWithEmailPassword(email, pwd);
              setView('ADMIN');
              window.location.href = '/?page=admin';
              return { success: true };
            } catch (error) {
              console.error('Admin login failed:', error);
              return {
                success: false,
                error:
                  error instanceof Error
                    ? error.message
                    : 'Admin login failed. Please try again.'
              };
            }
          }}
          onSendVerification={async (email, pwd) => {
            await sendAdminVerificationEmail(email, pwd);
          }}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen flex flex-col selection:bg-indigo-500 selection:text-white overflow-x-hidden">
      <Navbar currentView={view} onViewChange={setView} />

      <main className="flex-grow pt-36 md:pt-32 pb-20 relative z-10 w-full">
        {view === 'HOME' && (
          <HomeView
            events={events}
            onRegister={handleRegisterClick}
            onNavigateToEvents={() => setView('EVENTS')}
          />
        )}

        <div className="max-w-7xl mx-auto px-6">
          {view === 'SCHEDULE' && <ScheduleView events={events} />}

          {view === 'EVENTS' && (
            <EventsView events={events} onRegister={handleRegisterClick} />
          )}

          {view === 'REGISTRATION' && selectedEvent && (
            <RegistrationForm
              event={selectedEvent}
              onSubmit={handleRegistrationSubmit}
              onCancel={() => setView('EVENTS')}
            />
          )}

          {view === 'ADMIN' && (
            <Suspense
              fallback={<div className="py-12 text-center text-zinc-400">Loading admin panel...</div>}
            >
              <AdminView
                registrations={registrations}
                events={events}
                onUpdateEvent={handleUpdateEvent}
                onDeleteRegistration={handleDeleteRegistration}
                onUpdateRegistration={handleUpdateRegistration}
                onRefreshData={handleRefreshAdminData}
                onLogout={handleAdminLogout}
              />
            </Suspense>
          )}
        </div>
      </main>

      <footer className="py-24 border-t border-white/5 bg-zinc-950/40 backdrop-blur-xl w-full">
        <div className="max-w-7xl mx-auto px-6">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-12">
            <div className="space-y-6">
              <div className="flex items-center gap-4">
                <div
                  className="w-10 h-10 rounded-2xl border border-white/10 flex items-center justify-center text-[12px] font-black text-white cursor-pointer hover:border-indigo-500 transition-colors"
                  onClick={() => {
                    window.location.href = isAdminAuthenticated
                      ? '/?page=admin'
                      : '/?page=admin-login';
                  }}
                >
                  AU
                </div>
                <div>
                  <p className="text-[11px] font-black uppercase tracking-[0.3em] text-white">
                    AURAX-2026
                  </p>
                  <p className="text-[9px] mono uppercase tracking-[0.2em] text-zinc-500">
                    Andhra University CSE Department
                  </p>
                </div>
              </div>
              <p className="text-[10px] text-zinc-600 max-w-xs leading-relaxed font-medium">
                Celebrating the Centenary Legacy of Engineering Excellence at Andhra
                University. 10 Decades of vision, 1 Aura of dominance.
              </p>
            </div>

            <div className="flex flex-col items-start md:items-end gap-6">
              <div className="space-y-2 text-left md:text-right">
                <p className="text-white text-xs md:text-sm font-black uppercase tracking-widest">
                  Follow us for more updates
                </p>
              </div>

              <a
                href="https://instagram.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center gap-4 px-6 md:px-10 py-4 md:py-6 rounded-2xl md:rounded-[2rem] border border-white/5 bg-white/[0.02] hover:bg-white hover:text-black transition-all duration-700 shadow-2xl"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="group-hover:scale-110 transition-transform"
                >
                  <rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect>
                  <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path>
                  <line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line>
                </svg>
                <span className="text-[11px] md:text-xs font-black uppercase tracking-[0.3em]">
                  Instagram
                </span>
              </a>
            </div>
          </div>

          <div className="mt-20 pt-10 border-t border-white/[0.03] text-center">
            <p className="text-[8px] mono uppercase tracking-[0.6em] text-zinc-800 font-bold">
              &copy; 2026 Andhra University // Department of CSE // Developed for the
              Centenary Celebration
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default App;
