import { createContext, useContext, type ReactNode } from 'react';

export interface ChatSessionValue {
	agentId: string | null;
	sessionId: string | null;
}

const ChatSessionContext = createContext<ChatSessionValue>({
	agentId: null,
	sessionId: null,
});

export function ChatSessionProvider({
	agentId,
	sessionId,
	children,
}: ChatSessionValue & { children: ReactNode }) {
	return (
		<ChatSessionContext.Provider value={{ agentId, sessionId }}>
			{children}
		</ChatSessionContext.Provider>
	);
}

export function useChatSession(): ChatSessionValue {
	return useContext(ChatSessionContext);
}
