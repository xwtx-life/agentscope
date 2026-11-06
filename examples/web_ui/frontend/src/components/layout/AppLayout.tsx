import { Outlet } from 'react-router-dom';

import { AppSidebar } from '@/components/layout/AppSidebar';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';

export function AppLayout() {
	return (
		<div className="flex h-screen min-h-0 overflow-hidden">
			{/* Override sidebar-wrapper min-h-svh so content cannot grow past the viewport
			    (that breaks nested overflow-y scrollers in chat). */}
			<SidebarProvider defaultOpen className="h-full min-h-0 overflow-hidden">
				<AppSidebar />
				<SidebarInset className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
					{/* Bound height so nested pages can scroll (Card overflow-hidden otherwise clips). */}
					<div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
						<Outlet />
					</div>
				</SidebarInset>
			</SidebarProvider>
		</div>
	);
}
