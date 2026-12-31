import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@fontsource/dm-sans/latin-400.css'
import '@fontsource/dm-sans/latin-500.css'
import '@fontsource/dm-sans/latin-600.css'
import '@fontsource/newsreader/latin-400.css'
import '@fontsource/newsreader/latin-500.css'
import '@fontsource/newsreader/latin-600.css'
import { App } from './App'
import { ErrorBoundary } from './components/error-boundary'
import { MotionProvider } from './components/motion'
import { AuthProvider } from './lib/auth'
import './index.css'
import './motion.css'
import './refinements.css'
import './family.css'
import './styles/workspace.css'
import './styles/overview.css'
import './styles/records.css'
import './styles/editions.css'
import './styles/journal.css'
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30000, retry: 1, refetchOnWindowFocus: false, networkMode: 'always' },
  },
})
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <MotionProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </MotionProvider>
      </ErrorBoundary>
    </QueryClientProvider>
  </React.StrictMode>,
)
