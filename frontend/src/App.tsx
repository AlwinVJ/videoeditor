import { Suspense, lazy } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { AppLayout } from "@/layouts/AppLayout";

const DashboardPage = lazy(() =>
  import("@/pages/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const EditorPage = lazy(() =>
  import("@/pages/EditorPage").then((m) => ({ default: m.EditorPage }))
);
const BrollPage = lazy(() =>
  import("@/pages/BrollPage").then((m) => ({ default: m.BrollPage }))
);
const PreviewPage = lazy(() =>
  import("@/pages/PreviewPage").then((m) => ({ default: m.PreviewPage }))
);
const SettingsPage = lazy(() =>
  import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);
const NotFoundPage = lazy(() =>
  import("@/pages/NotFoundPage").then((m) => ({ default: m.NotFoundPage }))
);

import {
  useBrollWorkflow,
  useEditorWorkflow,
  usePreviewWorkflow,
} from "@/hooks/useWorkflowHandlers";

function PageLoader() {
  return (
    <div className="flex min-h-[260px] items-center justify-center gap-2 text-xs text-[#8D91A5]">
      <Loader2 className="h-4 w-4 animate-spin text-[#6D4AFF]" />
      <span>Loading workspace...</span>
    </div>
  );
}

function ConnectedEditorPage() {
  const handlers = useEditorWorkflow();
  return <EditorPage handlers={handlers} />;
}

function ConnectedBrollPage() {
  const handlers = useBrollWorkflow();
  return <BrollPage handlers={handlers} />;
}

function ConnectedPreviewPage() {
  const handlers = usePreviewWorkflow();
  return <PreviewPage handlers={handlers} />;
}

export function App() {
  return (
    <ErrorBoundary fallbackTitle="Application Error">
      <BrowserRouter>
        <Routes>
          <Route element={<AppLayout />}>
            <Route
              path="/"
              element={
                <Suspense fallback={<PageLoader />}>
                  <DashboardPage />
                </Suspense>
              }
            />
            <Route
              path="/editor"
              element={
                <Suspense fallback={<PageLoader />}>
                  <ConnectedEditorPage />
                </Suspense>
              }
            />
            <Route
              path="/broll"
              element={
                <Suspense fallback={<PageLoader />}>
                  <ConnectedBrollPage />
                </Suspense>
              }
            />
            <Route
              path="/preview"
              element={
                <Suspense fallback={<PageLoader />}>
                  <ConnectedPreviewPage />
                </Suspense>
              }
            />
            <Route
              path="/settings"
              element={
                <Suspense fallback={<PageLoader />}>
                  <SettingsPage />
                </Suspense>
              }
            />
            <Route
              path="*"
              element={
                <Suspense fallback={<PageLoader />}>
                  <NotFoundPage />
                </Suspense>
              }
            />
          </Route>
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
