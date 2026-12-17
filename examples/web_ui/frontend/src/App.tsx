import { QueryClientProvider } from '@tanstack/react-query';
import { Onborda, OnbordaProvider } from 'onborda';
import { useEffect, useMemo, useState } from 'react';
import {
	createBrowserRouter,
	Navigate,
	RouterProvider,
	useNavigate,
} from 'react-router-dom';
import { Toaster } from 'sonner';

import { SkillHubPage } from './pages/skill';
import { clearSession, isLoggedIn } from '@/api/client';
import { RouteError } from '@/components/error/RouteError';
import { AppLayout } from '@/components/layout/AppLayout';
import { buildChatTour } from '@/components/tour/chatTourSteps';
import { TourCard } from '@/components/tour/TourCard';
import { UploadProvider } from '@/context/UploadContext';
import { subscribeToVoiceProfileChanges } from '@/hooks/useVoiceProfiles';
import { useTranslation } from '@/i18n/useI18n';
import { queryClient } from '@/lib/query-client';
import { AdminPage } from '@/pages/admin';
import { AuditPage } from '@/pages/audit';
import { ChannelPage } from '@/pages/channel';
import { ChatPage } from '@/pages/chat';
import { CredentialPage } from '@/pages/credential';
import { KnowledgePage } from '@/pages/knowledge';
import { LoginPage } from '@/pages/login';
import { ManagementPage } from '@/pages/management';
import { ProfilePage } from '@/pages/profile';
import { RegisterPage } from '@/pages/register';
import { SchedulePage } from '@/pages/schedule';
import { ensureFixedServerUrl, SetupPage } from '@/pages/setup';
import { UsersPage } from '@/pages/users';
import { VoiceProfilePage } from '@/pages/voice-profile';

// Pin API host for this deployment (overrides any stale localStorage value).
ensureFixedServerUrl();

function SetupPageRoute() {
	const navigate = useNavigate();
	return (
		<div className="h-screen">
			<SetupPage
				onComplete={() => {
					clearSession();
					navigate('/login', { replace: true });
				}}
			/>
		</div>
	);
}

function LoginPageRoute({ onAuthed }: { onAuthed: () => void }) {
	const navigate = useNavigate();
	ensureFixedServerUrl();
	if (isLoggedIn()) {
		return <Navigate to="/" replace />;
	}
	return (
		<div className="h-screen">
			<LoginPage
				onComplete={() => {
					onAuthed();
					navigate('/', { replace: true });
				}}
			/>
		</div>
	);
}

function RegisterPageRoute({ onAuthed }: { onAuthed: () => void }) {
	const navigate = useNavigate();
	ensureFixedServerUrl();
	if (isLoggedIn()) {
		return <Navigate to="/" replace />;
	}
	return (
		<div className="h-screen">
			<RegisterPage
				onComplete={() => {
					onAuthed();
					navigate('/', { replace: true });
				}}
			/>
		</div>
	);
}

function RequireAuth({ children }: { children: React.ReactNode }) {
	ensureFixedServerUrl();
	if (!isLoggedIn()) {
		return <Navigate to="/login" replace />;
	}
	return children;
}

function buildRouter(onAuthed: () => void) {
	return createBrowserRouter([
		{
			element: (
				<RequireAuth>
					<AppLayout />
				</RequireAuth>
			),
			errorElement: <RouteError />,
			children: [
				{
					errorElement: <RouteError />,
					children: [
						{ path: '/', element: <Navigate to="/chat" replace /> },
						{
							path: '/chat/:agentId?/:sessionId?/:memberId?',
							element: <ChatPage />,
						},
						{ path: '/schedule', element: <SchedulePage /> },
						{ path: '/channel', element: <ChannelPage /> },
						{ path: '/credential', element: <CredentialPage /> },
						{ path: '/mcp', element: <Navigate to="/chat" replace /> },
						{ path: '/mcp/:hubId', element: <Navigate to="/chat" replace /> },
						{ path: '/skill', element: <SkillHubPage /> },
						{ path: '/skill/:hubId', element: <SkillHubPage /> },
						{ path: '/knowledge', element: <KnowledgePage /> },
						{ path: '/knowledge/:kbId', element: <KnowledgePage /> },
						{ path: '/management', element: <ManagementPage /> },
						{ path: '/admin', element: <AdminPage /> },
						{ path: '/users', element: <UsersPage /> },
						{ path: '/audit', element: <AuditPage /> },
						{ path: '/profile', element: <ProfilePage /> },
						{ path: '/voice-profile', element: <VoiceProfilePage /> },
					],
				},
			],
		},
		{ path: '/setup', element: <SetupPageRoute />, errorElement: <RouteError /> },
		{
			path: '/login',
			element: <LoginPageRoute onAuthed={onAuthed} />,
			errorElement: <RouteError />,
		},
		{
			path: '/register',
			element: <RegisterPageRoute onAuthed={onAuthed} />,
			errorElement: <RouteError />,
		},
	]);
}

function App() {
	const { t } = useTranslation();
	// Bump key after login so RequireAuth re-reads localStorage on next navigation.
	const [, setAuthEpoch] = useState(0);
	const tours = useMemo(() => [buildChatTour(t)], [t]);
	const router = useMemo(
		() =>
			buildRouter(() => {
				setAuthEpoch((n) => n + 1);
			}),
		[],
	);
	useEffect(subscribeToVoiceProfileChanges, []);

	return (
		<QueryClientProvider client={queryClient}>
			<OnbordaProvider>
				<Onborda
					steps={tours}
					cardComponent={TourCard}
					shadowOpacity="0.6"
					cardTransition={{ type: 'spring', duration: 0.4 }}
				>
					<UploadProvider>
						<RouterProvider router={router} />
					</UploadProvider>
					<Toaster richColors position="top-right" />
				</Onborda>
			</OnbordaProvider>
		</QueryClientProvider>
	);
}

export default App;
