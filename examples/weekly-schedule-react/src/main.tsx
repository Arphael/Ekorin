import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Toast } from './components/Toast';
import { WizardProvider } from './state';
import { BuildView } from './views/BuildView';
import { ReviewView } from './views/ReviewView';
import { SavedScheduleView } from './views/SavedScheduleView';
import { StudentView } from './views/StudentView';
import './style.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <WizardProvider>
        <header className="topbar">
          <span className="brand">Valcourt Institute</span>
          <span className="tagline">Weekly schedule builder</span>
        </header>
        <Routes>
          <Route path="/" element={<Navigate to="/build" replace />} />
          <Route path="/build" element={<BuildView />} />
          <Route path="/student" element={<StudentView />} />
          <Route path="/review" element={<ReviewView />} />
          <Route path="/schedules/:id" element={<SavedScheduleView />} />
        </Routes>
        <Toast />
      </WizardProvider>
    </BrowserRouter>
  </StrictMode>,
);
