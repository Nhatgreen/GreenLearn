import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TopLeftNav } from './TopLeftNav';

const mockSwitchSpace = vi.fn();
const mockCreateSpace = vi.fn();
const mockRenameSpace = vi.fn().mockResolvedValue(true);
const mockSaveCurrentSpaceImmediately = vi.fn().mockResolvedValue(true);

let mockAuthState: { user: any; profile: any } = {
  user: null,
  profile: null,
};

let mockSaveStatus: 'idle' | 'saving' | 'saved' | 'error' = 'idle';

vi.mock('next/link', () => ({
  default: ({ children, onClick, href, ...props }: any) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        onClick?.(e);
      }}
      {...props}
    >
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('@/context/StudySpaceContext', () => ({
  useStudySpace: () => ({
    spaces: [
      {
        id: 'space-1',
        name: 'Giải tích 1',
        subject: 'Toán học',
        items: [],
      },
    ],
    activeSpaceId: 'space-1',
    activeSpace: {
      id: 'space-1',
      name: 'Giải tích 1',
      subject: 'Toán học',
      items: [],
    },
    switchSpace: mockSwitchSpace,
    createSpace: mockCreateSpace,
    renameSpace: mockRenameSpace,
    searchQuery: '',
    setSearchQuery: vi.fn(),
    selectItem: vi.fn(),
    transform: { x: 0, y: 0, scale: 1, rotation: 0 },
    resetDeskRotation: vi.fn(),
    setTransform: vi.fn(),
    isMultiplayerConnected: false,
    startHostingRoom: vi.fn(),
    multiplayerPermission: 'view_only',
    saveStatus: mockSaveStatus,
    saveCurrentSpaceImmediately: mockSaveCurrentSpaceImmediately,
  }),
}));

vi.mock('./PomodoroChip', () => ({
  PomodoroChip: () => null,
}));

describe('TopLeftNav Cloud Sync Indicator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState = { user: null, profile: null };
    mockSaveStatus = 'idle';
  });

  it('shows local-save cloud indicator in guest mode and triggers save on click', () => {
    render(<TopLeftNav />);
    const indicator = screen.getByTestId('cloud-sync-indicator');
    expect(indicator).toHaveAttribute('title', expect.stringContaining('trình duyệt'));

    fireEvent.click(indicator);
    expect(mockSaveCurrentSpaceImmediately).toHaveBeenCalledTimes(1);
  });

  it('displays saving, saved, and retry-on-error states when authenticated', () => {
    mockAuthState = { user: { id: 'u1', email: 'test@greenlearn.vn' }, profile: { display_name: 'Nhật' } };
    mockSaveStatus = 'saving';
    const { rerender } = render(<TopLeftNav />);

    expect(screen.getByTestId('cloud-sync-indicator')).toHaveAttribute('title', 'Đang đồng bộ...');
    expect(screen.getByText('Đang đồng bộ...')).toBeInTheDocument();

    mockSaveStatus = 'saved';
    rerender(<TopLeftNav />);
    expect(screen.getByTestId('cloud-sync-indicator')).toHaveAttribute('title', 'Đã lưu Cloud');
    expect(screen.getByText('Đã lưu Cloud')).toBeInTheDocument();

    mockSaveStatus = 'error';
    rerender(<TopLeftNav />);
    const retryBtn = screen.getByTestId('cloud-sync-indicator');
    expect(retryBtn).toHaveAttribute('title', 'Lỗi đồng bộ Cloud — Bấm thử lại');
    expect(screen.getByText('Lỗi — Bấm thử lại')).toBeInTheDocument();

    fireEvent.click(retryBtn);
    expect(mockSaveCurrentSpaceImmediately).toHaveBeenCalledTimes(1);
  });

  it('flushes active space immediately when clicking brand link back to Home', () => {
    render(<TopLeftNav />);
    const homeLink = screen.getByTitle('Trang chủ GreenLearn');
    fireEvent.click(homeLink);
    expect(mockSaveCurrentSpaceImmediately).toHaveBeenCalledTimes(1);
  });
});
