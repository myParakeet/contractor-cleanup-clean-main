import { Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { ArtifactPreviewPage } from "./pages/ArtifactPreviewPage";
import { ConfigurePage } from "./pages/ConfigurePage";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { RunDetailPage } from "./pages/RunDetailPage";
import { RunPage } from "./pages/RunPage";
import { RunsPage } from "./pages/RunsPage";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="configure" element={<ConfigurePage />} />
        <Route path="run" element={<RunPage />} />
        <Route path="runs" element={<RunsPage />} />
        <Route path="runs/:runId/artifacts/:artifactName" element={<ArtifactPreviewPage />} />
        <Route path="runs/:runId/:tab?" element={<RunDetailPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
