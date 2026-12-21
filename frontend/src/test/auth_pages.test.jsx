import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../context/AuthContext';
import { LoginPage } from '../pages/LoginPage';
import { RegisterPage } from '../pages/RegisterPage';

vi.mock('../services/authService', () => ({
  getCurrentUserRequest: vi.fn().mockRejectedValue({ response: { status: 401 } }),
  getGoogleAuthConfigRequest: vi.fn().mockResolvedValue({ enabled: false, clientId: null }),
  googleLoginRequest: vi.fn(),
  loginRequest: vi.fn(),
  registerRequest: vi.fn(),
  logoutRequest: vi.fn(),
}));

import { loginRequest, registerRequest } from '../services/authService';

function renderAuthRoute(initialEntry) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/" element={<div>Dashboard Home</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('Redesigned LoginPage & RegisterPage (unit tests)', () => {
  it('renders editorial LoginPage with showcase preview, toggles password visibility, and validates fields', async () => {
    const user = userEvent.setup();
    renderAuthRoute('/login');

    expect(await screen.findByText('Welcome back.')).toBeInTheDocument();
    expect(screen.getByText(/See risk clearly\./i)).toBeInTheDocument();
    expect(screen.getByText('Illustrative Preview')).toBeInTheDocument();
    expect(screen.getByText('Explainable ML insights')).toBeInTheDocument();
    expect(screen.getByText('Document Intelligence')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in with google/i })).toBeInTheDocument();

    // Honest notice when GOOGLE_CLIENT_ID is not yet configured on backend
    await user.click(screen.getByRole('button', { name: /sign in with google/i }));
    expect(await screen.findByText(/requires GOOGLE_CLIENT_ID/i)).toBeInTheDocument();

    const passwordInput = screen.getByLabelText(/^password$/i);
    expect(passwordInput).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: /show password/i }));
    expect(passwordInput).toHaveAttribute('type', 'text');

    await user.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByText(/email address is required/i)).toBeInTheDocument();
  });

  it('submits valid login credentials via AuthContext login API', async () => {
    const user = userEvent.setup();
    loginRequest.mockResolvedValueOnce({
      id: 'u1',
      fullName: 'Ada Analyst',
      email: 'ada@company.com',
      role: 'analyst',
    });

    renderAuthRoute('/login');

    await user.type(await screen.findByLabelText(/work email/i), 'ada@company.com');
    await user.type(screen.getByLabelText(/^password$/i), 'StrongPass1!');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(loginRequest).toHaveBeenCalledWith({
        email: 'ada@company.com',
        password: 'StrongPass1!',
      });
      expect(screen.getByText('Dashboard Home')).toBeInTheDocument();
    });
  });

  it('always redirects to Dashboard (/) on login even when redirected from another tab', async () => {
    const user = userEvent.setup();
    loginRequest.mockResolvedValueOnce({
      id: 'u1',
      fullName: 'Ada Analyst',
      email: 'ada@company.com',
      role: 'analyst',
    });

    render(
      <MemoryRouter
        initialEntries={[{ pathname: '/login', state: { from: { pathname: '/assistant' } } }]}
      >
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/assistant" element={<div>Assistant Route</div>} />
            <Route path="/" element={<div>Dashboard Home</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    await user.type(await screen.findByLabelText(/work email/i), 'ada@company.com');
    await user.type(screen.getByLabelText(/^password$/i), 'StrongPass1!');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(screen.getByText('Dashboard Home')).toBeInTheDocument();
      expect(screen.queryByText('Assistant Route')).not.toBeInTheDocument();
    });
  });

  it('renders RegisterPage with matching showcase and submits valid registration payload', async () => {
    const user = userEvent.setup();
    registerRequest.mockResolvedValueOnce({
      id: 'u2',
      fullName: 'Jordan Ellis',
      email: 'jordan@company.com',
      role: 'analyst',
    });

    renderAuthRoute('/register');

    expect(await screen.findByText('Create your workspace.')).toBeInTheDocument();
    expect(screen.getByText('Document Intelligence')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /continue with google/i })).toBeInTheDocument();

    // Honest notice when GOOGLE_CLIENT_ID is not yet configured on backend
    await user.click(screen.getByRole('button', { name: /continue with google/i }));
    expect(await screen.findByText(/requires GOOGLE_CLIENT_ID/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/full name/i), 'Jordan Ellis');
    await user.type(screen.getByLabelText(/work email/i), 'jordan@company.com');
    await user.type(screen.getByLabelText(/^password$/i), 'StrongPass1!');
    await user.type(screen.getByLabelText(/confirm password/i), 'StrongPass1!');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(registerRequest).toHaveBeenCalledWith({
        fullName: 'Jordan Ellis',
        email: 'jordan@company.com',
        password: 'StrongPass1!',
      });
      expect(screen.getByText('Dashboard Home')).toBeInTheDocument();
    });
  });
});
