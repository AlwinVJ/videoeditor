import { BrowserRouter, Route, Routes } from "react-router-dom";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { AppLayout } from "@/layouts/AppLayout";
import { DashboardPage } from "@/pages/DashboardPage";
import { EditorPage } from "@/pages/EditorPage";
import { BrollPage } from "@/pages/BrollPage";
import { PreviewPage } from "@/pages/PreviewPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import {
  useBrollWorkflow,
  useEditorWorkflow,
  usePreviewWorkflow,
} from "@/hooks/useWorkflowHandlers";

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
            <Route path="/" element={<DashboardPage />} />
            <Route path="/editor" element={<ConnectedEditorPage />} />
            <Route path="/broll" element={<ConnectedBrollPage />} />
            <Route path="/preview" element={<ConnectedPreviewPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
