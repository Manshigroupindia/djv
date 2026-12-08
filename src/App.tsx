import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AuthProvider } from '@/contexts/AuthContext';
import { ThemeProvider, useTheme } from '@/contexts/ThemeContext';
import { PwaProvider } from '@/contexts/PwaContext';
import { SharedPrivateProvider } from '@/contexts/SharedPrivateContext';
import { VaultSecurityProvider } from '@/contexts/VaultSecurityContext';
import { PwaOverlay } from '@/components/pwa/PwaOverlay';
import { SharedPrivateLayout } from '@/components/shared-private/SharedPrivateLayout';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { AppLayout } from '@/components/layout/AppLayout';
import { LoginPage } from '@/pages/LoginPage';
import { OverviewPage } from '@/pages/OverviewPage';
import { PrivateVaultPage } from '@/pages/PrivateVaultPage';
import { PrivateFolderDetailPage } from '@/pages/PrivateFolderDetailPage';
import { SharedPrivatePage } from '@/pages/SharedPrivatePage';
import { SharedPrivateFolderDetailPage } from '@/pages/SharedPrivateFolderDetailPage';
import { PublicGalleryPage } from '@/pages/PublicGalleryPage';
import { PublicFolderDetailPage } from '@/pages/PublicFolderDetailPage';
import { PublicSharePage } from '@/pages/PublicSharePage';
import { StorageDetailsPage } from '@/pages/StorageDetailsPage';
import { SecurityThreatsPage } from '@/pages/SecurityThreatsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { NotFoundPage } from '@/pages/NotFoundPage';

function AppRoutes() {
  const { resolvedTheme } = useTheme();

  return (
    <>
      <Toaster theme={resolvedTheme} position="top-right" richColors closeButton />
      <PwaOverlay />
      <BrowserRouter>
        <Routes>
          {/* Public authentication & shared link routes */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/share/media/:mediaId" element={<PublicSharePage />} />
          <Route path="/share/folder/:folderId" element={<PublicSharePage />} />

          {/* Isolated PIN-only Shared Private section (no Director Firebase auth required) */}
          <Route element={<SharedPrivateLayout />}>
            <Route path="/shared-private" element={<SharedPrivatePage />} />
            <Route path="/shared-private/:folderId" element={<SharedPrivateFolderDetailPage />} />
          </Route>

          {/* Protected Director routes */}
          <Route
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route path="/" element={<Navigate to="/overview" replace />} />
            <Route path="/overview" element={<OverviewPage />} />
            <Route path="/private" element={<PrivateVaultPage />} />
            <Route path="/private/:folderId" element={<PrivateFolderDetailPage />} />
            <Route path="/public" element={<PublicGalleryPage />} />
            <Route path="/public/folder/:folderId" element={<PublicFolderDetailPage />} />
            <Route path="/storage" element={<StorageDetailsPage />} />
            <Route path="/security" element={<SecurityThreatsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
    </>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <VaultSecurityProvider>
          <SharedPrivateProvider>
            <PwaProvider>
              <AppRoutes />
            </PwaProvider>
          </SharedPrivateProvider>
        </VaultSecurityProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
