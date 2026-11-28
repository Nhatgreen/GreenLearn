'use client';

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { DeskItem, StudySpace, CanvasTransform, PageContent, IntelineThread, DrawingStroke } from '@/types/studyspace';
import { INITIAL_SPACES } from '@/data/mockSpaces';
import { recognizeSmartShape } from '@/utils/smartShape';
import { useAuth } from '@/hooks/useAuth';
import { StudySpaceService } from '@/services/StudySpaceService';
import { OfflineQueue } from '@/services/OfflineQueue';
import { activeStrokeStore } from '@/lib/activeStrokeStore';
import {
  createUuid,
  isValidUuid,
  migrateLegacySpacesToUuid,
  migrateLegacyStrokesToUuid,
} from '@/lib/uuid';
import {
  saveItemPageImagesToIDB,
  loadItemPageImagesFromIDB,
  deleteItemPageImagesFromIDB,
} from '@/lib/indexeddb';
import {
  useRealtimeMultiplayer,
  PeerUser,
  DeskAction,
  VoiceSignal,
  stripItemForRealtimeBroadcast,
  sanitizePagesForRealtimeChunks,
  mergeSyncedDeskItems,
  filterSpacesForPersistence,
  isGuestEphemeralSession,
} from '@/hooks/useRealtimeMultiplayer';
import { useWebRtcVoiceChat } from '@/hooks/useWebRtcVoiceChat';
import {
  useDeskRealtimeSync,
  computeChangedDeskItems,
  markDeskItemsSaved,
  getDeskItemFingerprint,
  computeUnchangedPageItemIds,
  markDeskPagesSaved,
} from '@/hooks/useDeskRealtimeSync';
import {
  RoomBookImageService,
  getVisibleAndPrefetchPageNumbers,
  mergePageUrlsIntoPages,
  mergeIncomingPageChunks,
} from '@/services/RoomBookImageService';

export interface CreationPlacementTemplate {
  itemType?: import('@/types/studyspace').ItemType;
  text?: string;
  color?: string;
  width?: number;
  height?: number;
  typeLabel: string;
  codeSnippet?: string;
  codeLanguage?: string;
  mindMapColor?: string;
  mindMapParentId?: string;
  mindMapShape?: 'pill' | 'rectangle' | 'cloud';
  title?: string;
  coverColor?: string;
  pages?: { title?: string; text: string; image?: string }[];
  stickerData?: {
    type: 'emoji' | 'sticker' | 'gif';
    name: string;
    content: string;
    url?: string;
    isSvg?: boolean;
  };
}

interface StudySpaceContextType {
  spaces: StudySpace[];
  activeSpaceId: string;
  activeSpace: StudySpace;
  threads: IntelineThread[];
  transform: CanvasTransform;
  selectedItemId: string | null;
  searchQuery: string;
  isPanLocked: boolean;
  focusedItemId: string | null;
  isFocusNoticeVisible: boolean;
  enterFocusMode: (itemId: string, itemX: number, itemY: number, width: number, height: number) => void;
  exitFocusMode: () => void;
  triggerFocusNotice: () => void;
  switchSpace: (spaceId: string) => void;
  createSpace: (name: string, subject: string) => void;
  createSpaceFromTemplate?: (templateType: 'blank' | 'midterm' | 'curriculum_exam' | 'group_study', customName?: string) => string;
  setTransform: React.Dispatch<React.SetStateAction<CanvasTransform>>;
  panBy: (dx: number, dy: number) => void;
  zoomBy: (factor: number, originX?: number, originY?: number) => void;
  rotateDeskBy: (deltaDegrees: number, originX?: number, originY?: number) => void;
  resetDeskRotation: () => void;
  resetView: () => void;
  selectItem: (id: string | null) => void;
  updateItemPosition: (id: string, x: number, y: number) => void;
  updateDeskItem: (id: string, patch: Partial<DeskItem>) => void;
  updateItemDimensions?: (id: string, width: number, height: number) => void;
  updateItemRotation: (id: string, deltaAngle: number) => void;
  updateItemTitle?: (id: string, newTitle: string) => void;
  setItemRotation: (id: string, rotation: number) => void;
  bringToFront: (id: string) => void;
  turnBookPage: (id: string, direction: 'prev' | 'next', maxPages?: number) => void;
  setBookPage: (id: string, pageIndex: number) => void;
  combineIntoBinder: (targetId: string, draggedId: string) => boolean;
  detachPageFromBinder: (bookId: string, pageIndex: number) => void;
  convertPaperToBook?: (paperId: string, coverColor?: string) => void;
  addPageToBook: (bookId: string, pageData?: { title?: string; text?: string; image?: string }) => string;
  tidyUpDesk?: () => void;
  fitAllToScreen?: () => void;
  updateStickyNoteColor?: (id: string, color: string) => void;
  updateBookCoverColor?: (id: string, color: string) => void;
  updateStickyNoteText?: (id: string, text: string) => void;
  updateStickyNoteTextAlign?: (id: string, align: 'left' | 'center' | 'right') => void;
  updateStickyNoteIsBold?: (id: string, isBold: boolean) => void;
  addStickyNote: (text?: string, x?: number, y?: number, color?: string, width?: number, height?: number) => string;
  addBook: (title?: string, x?: number, y?: number, coverColor?: string, initialPages?: { title?: string; text: string; image?: string }[]) => string;
  addUploadedDocument: (
    title: string,
    pages: { title?: string; text: string; image?: string }[],
    options?: {
      spreadsheetData?: import('@/types/studyspace').SpreadsheetData;
      presentationData?: import('@/types/studyspace').PresentationData;
    }
  ) => void;
  addSpreadsheet: (title?: string, sheets?: import('@/types/studyspace').SpreadsheetSheet[]) => string;
  addPresentation: (title?: string, slides?: import('@/types/studyspace').PresentationSlide[]) => string;
  addMarketItemToSpace: (spaceId: string, marketItem: any) => void;
  removeDeskItem: (id: string) => void;
  setSearchQuery: (query: string) => void;
  togglePanLock: () => void;
  // Drawing & Note creation tools
  activeTool: import('@/types/studyspace').ActiveToolType;
  setActiveTool: (tool: import('@/types/studyspace').ActiveToolType) => void;
  penColor: string;
  setPenColor: (color: string) => void;
  penWidthLevel: 'small' | 'medium' | 'large';
  setPenWidthLevel: (level: 'small' | 'medium' | 'large') => void;
  stickyCreationColor: string | null;
  setStickyCreationColor: (color: string | null) => void;
  stickyCreationTemplate: CreationPlacementTemplate | null;
  setStickyCreationTemplate: (template: CreationPlacementTemplate | null) => void;
  addCodeBlock: (snippet?: string, x?: number, y?: number, language?: string) => string;
  addMindMapNode: (text?: string, x?: number, y?: number, parentId?: string, color?: string) => string;
  addSticker: (
    sticker: { type: 'emoji' | 'sticker' | 'gif'; name: string; content: string; url?: string; isSvg?: boolean; width?: number; height?: number },
    x?: number,
    y?: number,
    customWidth?: number,
    customHeight?: number
  ) => string;
  addVoiceNote: (voiceData: import('@/types/studyspace').VoiceNoteData, x?: number, y?: number) => string;
  updateVoiceNoteTranscript: (id: string, transcript: string) => void;
  updateCodeBlock: (id: string, snippet: string, language?: string) => void;
  updateMindMapNode: (id: string, text: string, color?: string, shape?: 'pill' | 'rectangle' | 'cloud') => void;
  strokes: import('@/types/studyspace').DrawingStroke[];
  currentStroke: import('@/types/studyspace').DrawingStroke | null;
  startStroke: (point: { x: number; y: number }, color: string, width: number, isHighlighter: boolean) => void;
  appendPoint: (point: { x: number; y: number }) => void;
  finishStroke: () => void;
  cancelStroke: () => void;
  isFingerDrawingEnabled: boolean;
  setIsFingerDrawingEnabled: (enabled: boolean) => void;
  addStroke: (stroke: import('@/types/studyspace').DrawingStroke) => void;
  undoStroke: () => void;
  redoStroke: () => void;
  redoStack: import('@/types/studyspace').DrawingStroke[];
  clearStrokes: () => void;
  removeStrokeById: (id: string) => void;
  removeStrokesInBox: (box: { x1: number; y1: number; x2: number; y2: number }) => void;
  updateThreadSourceOffset: (threadId: string, offset: { x: number; y: number }) => void;
  addIntelineThread: (params: {
    sourceItemId: string;
    sourcePageNumber: number;
    selectedText: string;
    question: string;
    answer: string;
    sourceOffset?: { x: number; y: number };
  }) => string;
  isViewRotateMode: boolean;
  setIsViewRotateMode: React.Dispatch<React.SetStateAction<boolean>>;
  addExamSheet: (
    title: string, 
    questions: import('@/types/studyspace').ExamQuestion[], 
    timeLimitMinutes?: number,
    pos?: { x: number; y: number }
  ) => string;
  updateExamAnswer: (itemId: string, questionId: string, answerIdx: number) => void;
  gradeExam: (itemId: string) => void;
  resetExam: (itemId: string) => void;
  saveStatus?: 'idle' | 'saving' | 'saved' | 'error';
  saveErrorMessage?: string | null;
  saveCurrentSpaceImmediately: (options?: { spaceId?: string }) => Promise<boolean>;
  externalHighlightIds: string[];
  // Multiplayer Realtime Synchronized State
  multiplayerPeers: PeerUser[];
  isMultiplayerConnected: boolean;
  multiplayerRoomId: string | null;
  isMultiplayerHost: boolean;
  multiplayerPermission: 'view_only' | 'edit';
  setMultiplayerPermission: (perm: 'view_only' | 'edit') => void;
  startHostingRoom: (customRoomId?: string, permission?: 'view_only' | 'edit') => string;
  joinMultiplayerRoom: (roomId: string, permission?: 'view_only' | 'edit') => void;
  leaveMultiplayerRoom: () => void;
  broadcastDeskAction: (action: DeskAction) => void;
  isFollowPresenter: boolean;
  setIsFollowPresenter: (follow: boolean) => void;
  isViewerSession: () => boolean;
  isViewer: boolean;
  // WebRTC Voice Chat State & Controls
  isMicOn: boolean;
  isMuted: boolean;
  isDeafened: boolean;
  isSpeaking: boolean;
  speakingPeers: Record<string, boolean>;
  peerAudioVolumes: Record<string, number>;
  setPeerAudioVolume: (peerId: string, volume: number) => void;
  toggleMic: () => Promise<void>;
  toggleMute: () => void;
  toggleDeafen: () => void;
  micError: string | null;
  // Batch Space Deletion
  deleteSpaces: (spaceIds: string[]) => Promise<boolean>;
  // Space Renaming
  renameSpace: (spaceId: string, newName: string) => Promise<boolean>;
}

const DEFAULT_TRANSFORM: CanvasTransform = {
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0
};

function offloadAndStripDataImages(spacesList: StudySpace[]): {
  lightweight: StudySpace[];
  imageBatches: Array<{ itemId: string; images: Record<number, string> }>;
} {
  const imageBatches: Array<{ itemId: string; images: Record<number, string> }> = [];
  const lightweight = spacesList.map((s) => {
    let spaceChanged = false;
    const nextItems = (s.items || []).map((item) => {
      if (!item.pages || item.pages.length === 0) return item;
      const images: Record<number, string> = {};
      let hasDataImage = false;
      const nextPages = item.pages.map((p) => {
        if (p.image && p.image.startsWith('data:')) {
          images[p.pageNumber] = p.image;
          hasDataImage = true;
          return { ...p, image: undefined };
        }
        return p;
      });
      if (!hasDataImage) return item;
      spaceChanged = true;
      imageBatches.push({ itemId: item.id, images });
      return { ...item, pages: nextPages };
    });
    return spaceChanged ? { ...s, items: nextItems } : s;
  });
  return { lightweight, imageBatches };
}

function saveSpacesToLocalStorageSafely(spacesList: StudySpace[]): void {
  if (typeof window === 'undefined') return;
  const { lightweight, imageBatches } = offloadAndStripDataImages(spacesList);
  for (const batch of imageBatches) {
    void saveItemPageImagesToIDB(batch.itemId, batch.images);
  }
  if (imageBatches.length > 0) {
    // Sách PDF có ảnh base64 nặng -> lưu bản nhẹ vào localStorage để tránh QuotaExceededError (5MB), ảnh đã nằm ở IndexedDB
    localStorage.setItem('greenlearn_spaces', JSON.stringify(lightweight));
    return;
  }
  const rawJson = JSON.stringify(spacesList);
  try {
    localStorage.setItem('greenlearn_spaces', rawJson);
  } catch {
    localStorage.setItem('greenlearn_spaces', JSON.stringify(lightweight));
  }
}

async function hydrateSpacesImagesFromIDB(
  spacesList: StudySpace[]
): Promise<StudySpace[] | null> {
  const missingItems: Array<{ spaceId: string; itemId: string }> = [];
  for (const s of spacesList) {
    for (const item of s.items || []) {
      if (item.pages && item.pages.some((p) => !p.image)) {
        missingItems.push({ spaceId: s.id, itemId: item.id });
      }
    }
  }
  if (missingItems.length === 0) return null;

  const resolvedImages = new Map<string, Record<number, string>>();
  await Promise.all(
    missingItems.map(async ({ itemId }) => {
      if (resolvedImages.has(itemId)) return;
      const imgs = await loadItemPageImagesFromIDB(itemId);
      if (imgs && Object.keys(imgs).length > 0) {
        resolvedImages.set(itemId, imgs);
      }
    })
  );
  if (resolvedImages.size === 0) return null;

  let anyUpdated = false;
  const hydrated = spacesList.map((s) => {
    let sChanged = false;
    const nextItems = (s.items || []).map((item) => {
      const imgs = resolvedImages.get(item.id);
      if (!imgs || !item.pages) return item;
      let iChanged = false;
      const nextPages = item.pages.map((p) => {
        if (!p.image && imgs[p.pageNumber]) {
          iChanged = true;
          return { ...p, image: imgs[p.pageNumber] };
        }
        return p;
      });
      if (!iChanged) return item;
      sChanged = true;
      anyUpdated = true;
      return { ...item, pages: nextPages };
    });
    return sChanged ? { ...s, items: nextItems } : s;
  });

  return anyUpdated ? hydrated : null;
}

const StudySpaceContext = createContext<StudySpaceContextType | null>(null);

export function StudySpaceProvider({ children }: { children: React.ReactNode }) {
  const { user, status, profile } = useAuth();
  const [activeSpaceId, setActiveSpaceId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const room = params.get('room');
      if (room) return room;
      const space = params.get('space');
      if (space) return space;
      const savedActive = localStorage.getItem('greenlearn_active_space_id') || localStorage.getItem('vitudy_active_space_id');
      if (savedActive) return savedActive;
    }
    return INITIAL_SPACES[0].id;
  });

  const [spaces, setSpaces] = useState<StudySpace[]>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const room = params.get('room');
      if (room) {
        const roomSpace: StudySpace = {
          id: room,
          name: `Bàn học nhóm (${room.slice(-6).toUpperCase()})`,
          subject: 'Học nhóm trực tuyến',
          description: `Bàn học đồng bộ cùng bạn qua phòng ${room}`,
          isEphemeralRoom: true,
          items: [],
          threads: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastOpenedAt: new Date().toISOString()
        };
        return [roomSpace, ...INITIAL_SPACES];
      }
    }
    return INITIAL_SPACES;
  });
  const syncedRemoteSpaceRef = useRef<{ items: DeskItem[]; strokes: DrawingStroke[]; spaceName?: string } | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [transform, setTransform] = useState<CanvasTransform>(DEFAULT_TRANSFORM);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const selectedItemIdRef = useRef<string | null>(null);
  selectedItemIdRef.current = selectedItemId;
  const savedItemFingerprintsRef = useRef<Map<string, Map<string, string>>>(new Map());
  const savedPageFingerprintsRef = useRef<Map<string, Map<string, string>>>(new Map());
  const activeGuestRoomIdRef = useRef<string | null>(null);
  const ownedSpaceIdsRef = useRef<Set<string>>(new Set());
  const isMultiplayerGuestRef = useRef(false);
  const [externalHighlightIds, setExternalHighlightIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isPanLocked, setIsPanLocked] = useState(false);
  const [maxZIndex, setMaxZIndex] = useState(20);
  const [isViewRotateMode, setIsViewRotateMode] = useState(false);

  // Focus Reading Mode state
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);
  const [preFocusTransform, setPreFocusTransform] = useState<CanvasTransform | null>(null);
  const [isFocusNoticeVisible, setIsFocusNoticeVisible] = useState(false);
  const focusNoticeTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const triggerFocusNotice = () => {
    setIsFocusNoticeVisible(true);
    if (focusNoticeTimeoutRef.current) {
      clearTimeout(focusNoticeTimeoutRef.current);
    }
    focusNoticeTimeoutRef.current = setTimeout(() => {
      setIsFocusNoticeVisible(false);
    }, 3200);
  };

  const enterFocusMode = (itemId: string, itemX: number, itemY: number, width: number, height: number) => {
    setPreFocusTransform({ ...transform });
    setFocusedItemId(itemId);
    setIsFocusNoticeVisible(false);

    if (typeof window !== 'undefined') {
      const screenW = window.innerWidth;
      const screenH = window.innerHeight;
      // Top margin of ~22px so top edge of book/document sits just slightly below browser top edge
      const topGap = 22;
      const bottomGap = 26;
      const availableH = screenH - (topGap + bottomGap);
      const availableW = screenW - 48; // 24px each side

      // Scale to fit screen height to the maximum extent
      const targetScale = Math.min(availableH / height, availableW / width);
      const scaledW = width * targetScale;

      const targetX = (screenW - scaledW) / 2 - itemX * targetScale;
      const targetY = topGap - itemY * targetScale;

      setTransform({
        x: Math.round(targetX),
        y: Math.round(targetY),
        scale: Number(targetScale.toFixed(3)),
        rotation: 0
      });
    }
  };

  const exitFocusMode = () => {
    setFocusedItemId(null);
    setIsFocusNoticeVisible(false);
    if (preFocusTransform) {
      setTransform(preFocusTransform);
    }
  };

  // Drawing & Note creation tools state
  const [activeTool, setActiveTool] = useState<import('@/types/studyspace').ActiveToolType>('cursor');
  const [penColor, setPenColor] = useState<string>('#2563eb');
  const [penWidthLevel, setPenWidthLevel] = useState<'small' | 'medium' | 'large'>('medium');
  const [stickyCreationColor, setStickyCreationColor] = useState<string | null>(null);
  const [stickyCreationTemplate, setStickyCreationTemplate] = useState<CreationPlacementTemplate | null>(null);
  const [strokes, setStrokes] = useState<import('@/types/studyspace').DrawingStroke[]>([]);
  // High-frequency in-progress stroke is decoupled into activeStrokeStore to eliminate 60-120fps re-renders of the root context

  // Multiplayer Realtime Synchronized State & Dispatcher
  const isApplyingRemoteAction = useRef(false);
  const spacesRef = useRef(spaces);
  spacesRef.current = spaces;
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const activeSpaceIdRef = useRef(activeSpaceId);
  activeSpaceIdRef.current = activeSpaceId;
  const multiplayerPeersRef = useRef<PeerUser[]>([]);

  const broadcastDeskActionRef = useRef<(action: DeskAction) => void>(() => {});
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = user?.id || null;
  const multiplayerRoomIdRef = useRef<string | null>(null);
  const isMultiplayerHostRef = useRef<boolean>(false);
  const multiplayerUserIdRef = useRef<string>('');
  const requestedPageKeysRef = useRef<Map<string, number>>(new Map());
  const pageChunkTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const broadcastItemPagesChunks = useCallback(
    (itemId: string, pages: PageContent[], targetId?: string) => {
      if (!pages || pages.length === 0) return;
      const pageChunks = sanitizePagesForRealtimeChunks(pages, 20);
      if (pageChunks.length <= 4) {
        pageChunks.forEach((chunk, idx) => {
          broadcastDeskActionRef.current({
            type: 'SYNC_ITEM_PAGES',
            payload: {
              ...(targetId ? { targetId } : {}),
              itemId,
              pages: chunk,
              isFirstChunk: idx === 0,
            },
          });
        });
        return;
      }

      // Giãn nhịp khi sách nhiều trang (>80 trang) để không chạm giới hạn 20 events/sec của Supabase Realtime
      pageChunks.forEach((chunk, idx) => {
        const sendChunk = () => {
          broadcastDeskActionRef.current({
            type: 'SYNC_ITEM_PAGES',
            payload: {
              ...(targetId ? { targetId } : {}),
              itemId,
              pages: chunk,
              isFirstChunk: idx === 0,
            },
          });
        };
        if (idx === 0) {
          sendChunk();
        } else {
          const t = setTimeout(sendChunk, idx * 55);
          pageChunkTimersRef.current.push(t);
        }
      });
    },
    []
  );

  useEffect(() => {
    return () => {
      for (const t of pageChunkTimersRef.current) clearTimeout(t);
      pageChunkTimersRef.current = [];
    };
  }, []);

  const requestVisiblePagesForItem = useCallback((item: DeskItem) => {
    const rId = multiplayerRoomIdRef.current;
    const reqUid = multiplayerUserIdRef.current;
    if (!rId || isMultiplayerHostRef.current || !reqUid) return;
    if (item.type !== 'book' && item.type !== 'paper') return;

    const needed = getVisibleAndPrefetchPageNumbers(item, 2);
    if (needed.length === 0) return;

    const now = Date.now();
    const toFetch = needed.filter((pNum) => {
      const k = `${rId}:${item.id}:${pNum}`;
      const last = requestedPageKeysRef.current.get(k) || 0;
      if (now - last < 4_000) return false;
      requestedPageKeysRef.current.set(k, now);
      return true;
    });

    if (toFetch.length > 0) {
      broadcastDeskActionRef.current({
        type: 'REQUEST_PAGE',
        payload: {
          requesterId: reqUid,
          itemId: item.id,
          pageNumbers: toFetch,
        },
      });
    }
  }, []);

  const currentUserName = profile?.display_name 
    || (typeof window !== 'undefined' ? (localStorage.getItem('greenlearn_nickname') || localStorage.getItem('vitudy_nickname')) : '') 
    || (user?.email ? user.email.split('@')[0] : 'Bạn học');

  const handleRemoteDeskAction = useCallback((action: DeskAction) => {
    isApplyingRemoteAction.current = true;
    try {
      const curSpaceId = activeSpaceIdRef.current;
      switch (action.type) {
        case 'ITEM_MOVE': {
          const { id, x, y } = action.payload;
          setSpaces(prev => prev.map(s => {
            if (s.id !== curSpaceId) return s;
            return {
              ...s,
              items: s.items.map(it => it.id === id ? { ...it, x, y } : it)
            };
          }));
          break;
        }
        case 'ITEM_ROTATE': {
          const { id, rotation } = action.payload;
          setSpaces(prev => prev.map(s => {
            if (s.id !== curSpaceId) return s;
            return {
              ...s,
              items: s.items.map(it => it.id === id ? { ...it, rotation } : it)
            };
          }));
          break;
        }
        case 'PAGE_TURN': {
          const { id, pageIndex } = action.payload;
          setSpaces(prev => prev.map(s => {
            if (s.id !== curSpaceId) return s;
            return {
              ...s,
              items: s.items.map(it => it.id === id ? { ...it, currentPageIndex: pageIndex } : it)
            };
          }));
          const turnedItem = spacesRef.current
            .find(s => s.id === curSpaceId)
            ?.items.find(it => it.id === id);
          if (turnedItem) {
            requestVisiblePagesForItem({ ...turnedItem, currentPageIndex: pageIndex });
          }
          break;
        }
        case 'ADD_ITEM': {
          const { item } = action.payload;
          setSpaces(prev => prev.map(s => {
            if (s.id !== curSpaceId) return s;
            if (s.items.some(it => it.id === item.id)) return s;
            return {
              ...s,
              items: [...s.items, item]
            };
          }));
          requestVisiblePagesForItem(item);
          break;
        }
        case 'DELETE_ITEM': {
          const { id } = action.payload;
          setSpaces(prev => prev.map(s => {
            if (s.id !== curSpaceId) return s;
            return {
              ...s,
              items: s.items.filter(it => it.id !== id)
            };
          }));
          break;
        }
        case 'UPDATE_ITEM_TEXT': {
          const { id, text } = action.payload;
          setSpaces(prev => prev.map(s => {
            if (s.id !== curSpaceId) return s;
            return {
              ...s,
              items: s.items.map(it => it.id === id ? { ...it, stickyText: text } : it)
            };
          }));
          break;
        }
        case 'DRAW_STROKE': {
          const { stroke } = action.payload;
          setStrokes(prev => {
            if (prev.some(st => st.id === stroke.id)) return prev;
            return [...prev, stroke];
          });
          break;
        }
        case 'CLEAR_STROKES': {
          setStrokes([]);
          break;
        }
        case 'REMOVE_STROKE': {
          const { id } = action.payload;
          setStrokes(prev => prev.filter(st => st.id !== id));
          break;
        }
        case 'SYNC_SPACE_ITEMS': {
          const { items, spaceName } = action.payload as any;
          const targetId = activeSpaceIdRef.current;
          
          if (Array.isArray(items)) {
            const mergedForRef = mergeSyncedDeskItems(
              syncedRemoteSpaceRef.current?.items || [],
              items
            );
            syncedRemoteSpaceRef.current = {
              ...(syncedRemoteSpaceRef.current || { strokes: [] }),
              items: mergedForRef,
              spaceName: spaceName || syncedRemoteSpaceRef.current?.spaceName
            };
            setSpaces(prev => {
              const exists = prev.some(s => s.id === targetId);
              const friendlyName = spaceName ? (spaceName.startsWith('Bàn học nhóm') ? spaceName : `Bàn học cùng bạn: ${spaceName}`) : undefined;
              if (exists) {
                return prev.map(s => {
                  if (s.id !== targetId) return s;
                  return {
                    ...s,
                    name: friendlyName || s.name,
                    items: mergeSyncedDeskItems(s.items, items)
                  };
                });
              } else {
                const newSharedSpace: StudySpace = {
                  id: targetId,
                  name: friendlyName || `Bàn học nhóm (${targetId.slice(-6).toUpperCase()})`,
                  subject: 'Học nhóm trực tuyến',
                  description: 'Bàn học được chia sẻ trực tuyến cùng bạn học',
                  isEphemeralRoom: true,
                  items: [...mergedForRef],
                  threads: [],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                  lastOpenedAt: new Date().toISOString()
                };
                return [newSharedSpace, ...prev];
              }
            });
            for (const it of mergedForRef) {
              requestVisiblePagesForItem(it);
            }
          }
          break;
        }
        case 'SYNC_ITEM_PAGES': {
          const { itemId, pages: chunkPages, isFirstChunk } = action.payload as any;
          const targetId = activeSpaceIdRef.current;
          if (!itemId || !Array.isArray(chunkPages)) break;

          if (syncedRemoteSpaceRef.current) {
            syncedRemoteSpaceRef.current.items = syncedRemoteSpaceRef.current.items.map((it) =>
              it.id === itemId
                ? { ...it, pages: mergeIncomingPageChunks(it.pages, chunkPages, isFirstChunk) }
                : it
            );
          }
          setSpaces((prev) =>
            prev.map((s) =>
              s.id !== targetId
                ? s
                : {
                    ...s,
                    items: s.items.map((it) =>
                      it.id === itemId
                        ? { ...it, pages: mergeIncomingPageChunks(it.pages, chunkPages, isFirstChunk) }
                        : it
                    ),
                  }
            )
          );
          break;
        }
        case 'REQUEST_PAGE': {
          if (!isMultiplayerHostRef.current) break;
          const { requesterId, itemId, pageNumbers } = action.payload;
          const hostUid = userIdRef.current;
          const rId = multiplayerRoomIdRef.current;
          if (!hostUid || !rId || !itemId || !Array.isArray(pageNumbers) || pageNumbers.length === 0) {
            break;
          }
          const curSpace =
            spacesRef.current.find((s) => s.id === curSpaceId) || spacesRef.current[0];
          const targetItem = curSpace?.items.find((it) => it.id === itemId);
          if (!targetItem || !targetItem.pages || targetItem.pages.length === 0) break;

          void RoomBookImageService.ensureUploadedAndSignedUrls({
            userId: hostUid,
            roomId: rId,
            itemId,
            pages: targetItem.pages,
            pageNumbers: pageNumbers.slice(0, 6),
          }).then((urls) => {
            if (Object.keys(urls).length > 0) {
              broadcastDeskActionRef.current({
                type: 'PAGE_URLS',
                payload: {
                  targetId: requesterId,
                  itemId,
                  urls,
                },
              });
            }
          });
          break;
        }
        case 'PAGE_URLS': {
          const { itemId, urls } = action.payload;
          const targetId = activeSpaceIdRef.current;
          if (!itemId || !urls || typeof urls !== 'object') break;

          if (syncedRemoteSpaceRef.current) {
            syncedRemoteSpaceRef.current.items = syncedRemoteSpaceRef.current.items.map((it) =>
              it.id === itemId ? { ...it, pages: mergePageUrlsIntoPages(it.pages || [], urls) } : it
            );
          }
          setSpaces((prev) =>
            prev.map((s) =>
              s.id !== targetId
                ? s
                : {
                    ...s,
                    items: s.items.map((it) =>
                      it.id === itemId
                        ? { ...it, pages: mergePageUrlsIntoPages(it.pages || [], urls) }
                        : it
                    ),
                  }
            )
          );
          break;
        }
        case 'SYNC_SPACE_STROKES': {
          const { strokes: chunkStrokes, isChunk, isFirstChunk } = action.payload as any;
          if (Array.isArray(chunkStrokes)) {
            if (isChunk && !isFirstChunk) {
              setStrokes(prev => {
                const existingIds = new Set(prev.map(s => s.id));
                const newOnly = chunkStrokes.filter(s => !existingIds.has(s.id));
                const merged = [...prev, ...newOnly];
                if (syncedRemoteSpaceRef.current) {
                  syncedRemoteSpaceRef.current.strokes = merged;
                }
                return merged;
              });
            } else {
              setStrokes([...chunkStrokes]);
              if (syncedRemoteSpaceRef.current) {
                syncedRemoteSpaceRef.current.strokes = [...chunkStrokes];
              }
            }
          }
          break;
        }
        case 'SYNC_SPACE_STATE': {
          const { items, strokes: remoteStrokes, spaceName } = action.payload as any;
          const targetId = activeSpaceIdRef.current;
          
          if (Array.isArray(items)) {
            const mergedForRef = mergeSyncedDeskItems(
              syncedRemoteSpaceRef.current?.items || [],
              items
            );
            syncedRemoteSpaceRef.current = {
              items: mergedForRef,
              strokes: Array.isArray(remoteStrokes) ? [...remoteStrokes] : [],
              spaceName: spaceName || syncedRemoteSpaceRef.current?.spaceName
            };
            setSpaces(prev => {
              const exists = prev.some(s => s.id === targetId);
              const friendlyName = spaceName ? (spaceName.startsWith('Bàn học nhóm') ? spaceName : `Bàn học cùng bạn: ${spaceName}`) : undefined;
              if (exists) {
                return prev.map(s => {
                  if (s.id !== targetId) return s;
                  return {
                    ...s,
                    name: friendlyName || s.name,
                    items: mergeSyncedDeskItems(s.items, items)
                  };
                });
              } else {
                const newSharedSpace: StudySpace = {
                  id: targetId,
                  name: friendlyName || `Bàn học nhóm (${targetId.slice(-6).toUpperCase()})`,
                  subject: 'Học nhóm trực tuyến',
                  description: 'Bàn học được chia sẻ trực tuyến cùng bạn học',
                  isEphemeralRoom: true,
                  items: [...mergedForRef],
                  threads: [],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                  lastOpenedAt: new Date().toISOString()
                };
                return [newSharedSpace, ...prev];
              }
            });
            for (const it of mergedForRef) {
              requestVisiblePagesForItem(it);
            }
          }
          if (Array.isArray(remoteStrokes)) {
            setStrokes([...remoteStrokes]);
          }
          break;
        }
      }
    } finally {
      isApplyingRemoteAction.current = false;
    }
  }, [requestVisiblePagesForItem]);

  const handleRequestSpaceState = useCallback((requesterId?: string) => {
    const curSpace = spacesRef.current.find(s => s.id === activeSpaceIdRef.current) || spacesRef.current[0];
    const items = curSpace?.items || [];
    const strokes = strokesRef.current || [];
    const spaceName = curSpace?.name || 'Bàn học';
    const spaceId = activeSpaceIdRef.current;

    // 1. Gửi vật thể mặt bàn (strip pages/base64 để luôn nhỏ < 20KB, 100% đến đích ngay lập tức)
    const lightweightItems = items.map(stripItemForRealtimeBroadcast);
    broadcastDeskActionRef.current({
      type: 'SYNC_SPACE_ITEMS',
      payload: {
        targetId: requesterId || 'all',
        spaceId,
        spaceName,
        items: lightweightItems
      }
    });

    // 1b. Gửi các trang nội dung (text) theo từng chunk 20 trang để không vượt giới hạn 256KB
    for (const item of items) {
      if (item.pages && item.pages.length > 0) {
        broadcastItemPagesChunks(item.id, item.pages, requesterId || 'all');
      }
    }

    // 2. Gửi các nét vẽ chia nhỏ (chunked) để không vượt giới hạn 256KB của Supabase Realtime
    if (strokes.length === 0) {
      broadcastDeskActionRef.current({
        type: 'SYNC_SPACE_STROKES',
        payload: {
          targetId: requesterId || 'all',
          strokes: [],
          isChunk: false
        }
      });
    } else {
      const CHUNK_SIZE = 15;
      for (let i = 0; i < strokes.length; i += CHUNK_SIZE) {
        const chunk = strokes.slice(i, i + CHUNK_SIZE);
        const isFirstChunk = i === 0;
        broadcastDeskActionRef.current({
          type: 'SYNC_SPACE_STROKES',
          payload: {
            targetId: requesterId || 'all',
            strokes: chunk,
            isChunk: true,
            isFirstChunk,
            chunkIndex: Math.floor(i / CHUNK_SIZE),
            totalChunks: Math.ceil(strokes.length / CHUNK_SIZE)
          }
        });
      }
    }

    // 3. Gửi SYNC_SPACE_STATE dự phòng cho các client cũ (dùng lightweightItems để không bị rớt gói)
    broadcastDeskActionRef.current({
      type: 'SYNC_SPACE_STATE',
      payload: {
        targetId: requesterId || 'all',
        spaceId,
        spaceName,
        items: lightweightItems,
        strokes: strokes.slice(0, 30)
      }
    });
  }, [broadcastItemPagesChunks]);

  // Incoming Voice WebRTC signal callback reference
  const incomingVoiceSignalHandlerRef = useRef<((senderId: string, signal: VoiceSignal) => void) | null>(null);

  const handleIncomingVoiceSignal = useCallback((senderId: string, signal: VoiceSignal) => {
    incomingVoiceSignalHandlerRef.current?.(senderId, signal);
  }, []);

  const realtimeMultiplayer = useRealtimeMultiplayer({
    spaceId: activeSpaceId,
    currentUserName,
    transform,
    onDeskAction: handleRemoteDeskAction,
    onRequestSpaceState: handleRequestSpaceState,
    onVoiceSignal: handleIncomingVoiceSignal
  });
  const curActiveSpace = spaces.find(s => s.id === activeSpaceId) || null;
  const isGuestSessionNow = isGuestEphemeralSession({
    roomId: realtimeMultiplayer.roomId,
    isHost: realtimeMultiplayer.isHost,
    activeSpaceId,
    activeSpace: curActiveSpace,
    ownedSpaceIds: ownedSpaceIdsRef.current,
  });
  const guestRoomId = isGuestSessionNow ? realtimeMultiplayer.roomId : null;
  activeGuestRoomIdRef.current = guestRoomId;
  isMultiplayerGuestRef.current = isGuestSessionNow;

  const voiceChat = useWebRtcVoiceChat({
    currentUserId: realtimeMultiplayer.userId,
    peers: realtimeMultiplayer.peers,
    isConnected: realtimeMultiplayer.isConnected,
    sendVoiceSignal: realtimeMultiplayer.sendVoiceSignal,
    broadcastVoiceState: realtimeMultiplayer.broadcastVoiceState
  });

  useEffect(() => {
    incomingVoiceSignalHandlerRef.current = voiceChat.handleIncomingSignal;
  }, [voiceChat.handleIncomingSignal]);

  const {
    peers: multiplayerPeers,
    isConnected: isMultiplayerConnected,
    roomId: multiplayerRoomId,
    isHost: isMultiplayerHost,
    roomPermission: multiplayerPermission,
    setRoomPermission: setMultiplayerPermission,
    startHostingRoom,
    joinRoom: rawJoinMultiplayerRoom,
    leaveRoom: rawLeaveMultiplayerRoom,
    broadcastDeskAction,
    isFollowPresenter,
    setIsFollowPresenter
  } = realtimeMultiplayer;

  multiplayerRoomIdRef.current = multiplayerRoomId;
  isMultiplayerHostRef.current = isMultiplayerHost;
  multiplayerUserIdRef.current = realtimeMultiplayer.userId;
  multiplayerPeersRef.current = multiplayerPeers;

  useEffect(() => {
    if (status === 'authenticated' && user?.id) {
      void RoomBookImageService.cleanupStaleRoomFiles(multiplayerRoomIdRef.current);
    }
  }, [status, user?.id]);

  const leaveMultiplayerRoom = useCallback(() => {
    const leftRoomId = multiplayerRoomId;
    const wasHost = Boolean(leftRoomId && isMultiplayerHost);
    const wasGuest = Boolean(leftRoomId && !isMultiplayerHost);
    rawLeaveMultiplayerRoom();

    if (wasHost && leftRoomId) {
      void RoomBookImageService.cleanupRoomFiles(leftRoomId);
    }

    if (wasGuest && leftRoomId) {
      syncedRemoteSpaceRef.current = null;
      activeGuestRoomIdRef.current = null;
      isMultiplayerGuestRef.current = false;

      const isEphemeralLeftSpace = (s: StudySpace) =>
        s.id === leftRoomId &&
        !ownedSpaceIdsRef.current.has(s.id) &&
        Boolean(s.isEphemeralRoom);

      const remainingSpaces = spacesRef.current.filter((s) => !isEphemeralLeftSpace(s));
      if (remainingSpaces.length !== spacesRef.current.length) {
        setSpaces(remainingSpaces);
      }

      const activeWasEphemeral = spacesRef.current.some(
        (s) => s.id === activeSpaceIdRef.current && isEphemeralLeftSpace(s)
      );
      if (activeWasEphemeral && activeSpaceIdRef.current === leftRoomId) {
        let savedActiveId: string | null = null;
        try {
          savedActiveId =
            localStorage.getItem('greenlearn_active_space_id') ||
            localStorage.getItem('vitudy_active_space_id');
        } catch {}
        const fallbackSpace =
          (savedActiveId && remainingSpaces.find((s) => s.id === savedActiveId)) ||
          remainingSpaces[0];
        if (fallbackSpace) {
          setActiveSpaceId(fallbackSpace.id);
        }
      }
      setSelectedItemId(null);
    }
  }, [multiplayerRoomId, isMultiplayerHost, rawLeaveMultiplayerRoom]);

  const isViewerSession = useCallback((): boolean => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get('room');
      const roleParam = params.get('role');
      const permParam = params.get('perm');
      if (roomParam) {
        const isHostedLocally = localStorage.getItem('greenlearn_hosted_room_' + roomParam) === 'true';
        if (!isHostedLocally && (roleParam === 'viewer' || permParam === 'view_only' || multiplayerPermission === 'view_only')) {
          return true;
        }
      }
    }
    const inRoom = isMultiplayerConnected || Boolean(multiplayerRoomId);
    if (inRoom && !isMultiplayerHost && multiplayerPermission === 'view_only') {
      return true;
    }
    return false;
  }, [isMultiplayerConnected, multiplayerRoomId, isMultiplayerHost, multiplayerPermission]);

  const isViewer = isViewerSession();

  const joinMultiplayerRoom = useCallback((roomId: string, permission: 'view_only' | 'edit' = 'view_only') => {
    rawJoinMultiplayerRoom(roomId, permission);
    setActiveSpaceId(roomId);
    setSpaces(prev => {
      const exists = prev.some(s => s.id === roomId);
      if (exists) return prev;
      const roomSpace: StudySpace = {
        id: roomId,
        name: `Bàn học nhóm (${roomId.slice(-6).toUpperCase()})`,
        subject: 'Học nhóm trực tuyến',
        description: `Bàn học đồng bộ cùng bạn qua phòng ${roomId}`,
        isEphemeralRoom: true,
        items: [],
        threads: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastOpenedAt: new Date().toISOString()
      };
      return [roomSpace, ...prev];
    });
  }, [rawJoinMultiplayerRoom]);

  useEffect(() => {
    broadcastDeskActionRef.current = broadcastDeskAction;
  }, [broadcastDeskAction]);

  // Auto-flush offline queue when back online
  useEffect(() => {
    return OfflineQueue.initAutoFlush(() => {
      if (
        isLoadedRef.current &&
        (saveStatusRef.current === 'error' || hasPendingLocalChangesRef.current)
      ) {
        void saveCurrentSpaceImmediatelyRef.current?.();
      }
    });
  }, []);

  const startStroke = (point: { x: number; y: number }, color: string, width: number, isHighlighter: boolean) => {
    if (isViewerSession()) return;
    activeStrokeStore.setStroke({
      id: createUuid(),
      points: [point],
      color,
      width,
      isHighlighter
    });
  };

  const appendPoint = (point: { x: number; y: number }) => {
    activeStrokeStore.appendPoint(point);
  };

  const finishStroke = () => {
    const prev = activeStrokeStore.getStroke();
    activeStrokeStore.setStroke(null);
    if (!prev || prev.points.length <= 1) return;

    let finalPoints = prev.points;
    if (activeTool === 'smart_shape') {
      finalPoints = recognizeSmartShape(prev.points);
    }

    // Check if stroke started over a desk document (book, paper, or sticky note)
    const curSpace = spaces.find(s => s.id === activeSpaceId) || spaces[0];
    const sortedItems = [...(curSpace?.items || [])].sort((a, b) => b.zIndex - a.zIndex);
    const p0 = finalPoints[0];

    let targetItem: import('@/types/studyspace').DeskItem | null = null;
    let localPoints = finalPoints;

    for (const item of sortedItems) {
      const w = item.type === 'book' ? 980 : item.type === 'paper' ? (item.isExamSheet ? 380 : 360) : (item.width || 220);
      const h = item.type === 'book' ? 640 : item.type === 'paper' ? (item.isExamSheet ? 490 : 500) : (item.height || 200);

      const dx = p0.x - item.x;
      const dy = p0.y - item.y;
      const rad = (-item.rotation * Math.PI) / 180;
      const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
      const localY = dx * Math.sin(rad) + dy * Math.cos(rad);

      if (localX >= -10 && localX <= w + 10 && localY >= -10 && localY <= h + 10) {
        targetItem = item;
        localPoints = finalPoints.map(p => {
          const pdx = p.x - item.x;
          const pdy = p.y - item.y;
          return {
            x: Math.round((pdx * Math.cos(rad) - pdy * Math.sin(rad)) * 10) / 10,
            y: Math.round((pdx * Math.sin(rad) + pdy * Math.cos(rad)) * 10) / 10
          };
        });
        break;
      }
    }

    const completedStroke: import('@/types/studyspace').DrawingStroke = targetItem
      ? { ...prev, points: localPoints, attachedToItemId: targetItem.id }
      : { ...prev, points: finalPoints, attachedToItemId: undefined };

    setStrokes(s => [...s, completedStroke]);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'DRAW_STROKE', payload: { stroke: completedStroke } });
    }
  };

  const cancelStroke = () => {
    activeStrokeStore.setStroke(null);
  };

  const [isFingerDrawingEnabled, setIsFingerDrawingEnabledState] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('greenlearn_finger_drawing_enabled');
      if (saved !== null) return saved === 'true';
    }
    return true;
  });

  const setIsFingerDrawingEnabled = (enabled: boolean) => {
    setIsFingerDrawingEnabledState(enabled);
    if (typeof window !== 'undefined') {
      localStorage.setItem('greenlearn_finger_drawing_enabled', String(enabled));
    }
  };

  const [redoStack, setRedoStack] = useState<import('@/types/studyspace').DrawingStroke[]>([]);

  const addStroke = (stroke: import('@/types/studyspace').DrawingStroke) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setStrokes(prev => [...prev, stroke]);
    setRedoStack([]); // reset redo on new stroke
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'DRAW_STROKE', payload: { stroke } });
    }
  };

  const undoStroke = () => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setStrokes(prev => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack(r => [...r, last]);
      return prev.slice(0, -1);
    });
  };

  const redoStroke = () => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setRedoStack(prev => {
      if (prev.length === 0) return prev;
      const nextStroke = prev[prev.length - 1];
      setStrokes(s => [...s, nextStroke]);
      return prev.slice(0, -1);
    });
  };

  const clearStrokes = () => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setStrokes([]);
    setRedoStack([]);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'CLEAR_STROKES' });
    }
  };

  const removeStrokeById = (id: string) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setStrokes(prev => prev.filter(s => s.id !== id));
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'REMOVE_STROKE', payload: { id } });
    }
  };

  const removeStrokesInBox = (box: { x1: number; y1: number; x2: number; y2: number }) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    const minX = Math.min(box.x1, box.x2);
    const maxX = Math.max(box.x1, box.x2);
    const minY = Math.min(box.y1, box.y2);
    const maxY = Math.max(box.y1, box.y2);

    const curSpace = spaces.find(s => s.id === activeSpaceId) || spaces[0];

    setStrokes(prev => prev.filter(stroke => {
      if (stroke.attachedToItemId) {
        const item = curSpace?.items.find(i => i.id === stroke.attachedToItemId);
        if (item) {
          const rad = (item.rotation * Math.PI) / 180;
          const isInside = stroke.points.some(p => {
            const wx = item.x + p.x * Math.cos(rad) - p.y * Math.sin(rad);
            const wy = item.y + p.x * Math.sin(rad) + p.y * Math.cos(rad);
            return wx >= minX && wx <= maxX && wy >= minY && wy <= maxY;
          });
          return !isInside;
        }
      }
      const isInside = stroke.points.some(p => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY);
      return !isInside;
    }));
  };

  const updateThreadSourceOffset = (threadId: string, offset: { x: number; y: number }) => {
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          threads: (s.threads || []).map(t =>
            t.id === threadId ? { ...t, sourceOffset: offset } : t
          )
        };
      })
    );
  };

  // Deep NFC normalization & Zero-Emoji sanitizer for persistent storage safety (preserving all spaces, tabs & newlines)
  const removeEmojis = (str: string) => str.replace(/([\uD83C-\uDBFF\uDC00-\uDFFF]+|[\u2600-\u27BF])/g, '');
  const normalizeNFC = (text: string) => (text ? removeEmojis(text.normalize('NFC')) : '');

  // Load spaces on startup from Supabase Cloud (when authenticated) or localStorage (guest)
  useEffect(() => {
    let cancelled = false;

    // 1. Đọc không gian đã lưu từ localStorage trước để đảm bảo dữ liệu không bị mất khi reload
    let localSpaces: StudySpace[] | null = null;
    let localActiveId: string | null = null;

    try {
      const saved = localStorage.getItem('greenlearn_spaces') || localStorage.getItem('vitudy_spaces');
      localActiveId = localStorage.getItem('greenlearn_active_space_id') || localStorage.getItem('vitudy_active_space_id');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const deepNormalize = (data: any): any => {
            if (typeof data === 'string') return normalizeNFC(data);
            if (Array.isArray(data)) return data.map(deepNormalize);
            if (data && typeof data === 'object') {
              const res: any = {};
              for (const k of Object.keys(data)) {
                res[k] = deepNormalize(data[k]);
              }
              return res;
            }
            return data;
          };
          const filtered = filterSpacesForPersistence(deepNormalize(parsed) as StudySpace[], null);
          const migrated = migrateLegacySpacesToUuid(filtered);
          localSpaces = migrated.spaces;
          if (localActiveId && migrated.idMap.has(localActiveId)) {
            localActiveId = migrated.idMap.get(localActiveId)!;
          }
          if (migrated.changed) {
            try {
              saveSpacesToLocalStorageSafely(localSpaces);
              if (localActiveId) {
                localStorage.setItem('greenlearn_active_space_id', localActiveId);
              }
              for (const [oldSpaceId, newSpaceId] of migrated.idMap.entries()) {
                if (!localSpaces.some((s) => s.id === newSpaceId)) continue;
                const oldStrokesRaw = localStorage.getItem(`greenlearn_strokes_${oldSpaceId}`);
                if (oldStrokesRaw) {
                  const parsedStrokes = JSON.parse(oldStrokesRaw);
                  if (Array.isArray(parsedStrokes)) {
                    const mStrokes = migrateLegacyStrokesToUuid(parsedStrokes, migrated.idMap, newSpaceId);
                    localStorage.setItem(`greenlearn_strokes_${newSpaceId}`, JSON.stringify(mStrokes.strokes));
                    localStorage.removeItem(`greenlearn_strokes_${oldSpaceId}`);
                  }
                }
              }
            } catch {
              // ignore migration storage errors
            }
          }
        }
      }
    } catch {
      // fallback
    }

    // Đọc URL param ?space=XYZ và ?room=XYZ nếu có
    let urlSpaceId: string | null = null;
    let urlRoomId: string | null = null;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      urlSpaceId = params.get('space');
      urlRoomId = params.get('room');
    }

    const resolveTargetSpaceId = (spaceList: StudySpace[]) => {
      if (urlSpaceId && spaceList.some(s => s.id === urlSpaceId)) return urlSpaceId;
      if (urlRoomId) {
        const found = spaceList.find(s => s.id === urlRoomId || s.id === `shared-${urlRoomId}`);
        const cached = syncedRemoteSpaceRef.current;
        const currentRoomSpace = spacesRef.current.find(s => s.id === urlRoomId);

        if (found) {
          if (
            !ownedSpaceIdsRef.current.has(found.id) &&
            found.items.length === 0 &&
            cached?.items &&
            cached.items.length > 0
          ) {
            found.items = mergeSyncedDeskItems(found.items, cached.items);
          }
          return found.id;
        }

        const newSharedSpace: StudySpace = {
          id: urlRoomId,
          name: cached?.spaceName ? `Bàn học cùng bạn: ${cached.spaceName}` : (currentRoomSpace?.name || `Bàn học nhóm (${urlRoomId.slice(-6).toUpperCase()})`),
          subject: 'Học nhóm trực tuyến',
          description: `Bàn học đồng bộ cùng bạn qua phòng ${urlRoomId}`,
          isEphemeralRoom: true,
          items: cached?.items || currentRoomSpace?.items || [],
          threads: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastOpenedAt: new Date().toISOString()
        };
        spaceList.unshift(newSharedSpace);
        return newSharedSpace.id;
      }
      if (localActiveId && spaceList.some(s => s.id === localActiveId)) return localActiveId;
      return spaceList[0]?.id || 'default';
    };

    const hydrateAndApply = (list: StudySpace[], targetId: string) => {
      if (cancelled) return;
      setSpaces([...list]);
      setActiveSpaceId(targetId);

      if (syncedRemoteSpaceRef.current?.strokes && syncedRemoteSpaceRef.current.strokes.length > 0) {
        setStrokes(syncedRemoteSpaceRef.current.strokes);
      } else {
        try {
          const savedStrokes = localStorage.getItem(`greenlearn_strokes_${targetId}`);
          if (savedStrokes) {
            const parsedStrokes = JSON.parse(savedStrokes);
            if (Array.isArray(parsedStrokes)) {
              const migratedStrokes = migrateLegacyStrokesToUuid(parsedStrokes, new Map(), targetId);
              setStrokes(migratedStrokes.strokes);
            }
          }
        } catch {
          // ignore
        }
      }
      setIsLoaded(true);

      void hydrateSpacesImagesFromIDB(list).then((hydrated) => {
        if (cancelled || !hydrated) return;
        setSpaces((prev) => {
          const hydratedById = new Map(hydrated.map((s) => [s.id, s]));
          return prev.map((s) => {
            const hSpace = hydratedById.get(s.id);
            if (!hSpace) return s;
            const hItemsById = new Map(hSpace.items.map((it) => [it.id, it]));
            return {
              ...s,
              items: s.items.map((it) => {
                const hItem = hItemsById.get(it.id);
                if (!hItem || !it.pages) return it;
                const hPagesByNum = new Map(hItem.pages.map((p) => [p.pageNumber, p]));
                return {
                  ...it,
                  pages: it.pages.map((p) =>
                    !p.image && hPagesByNum.get(p.pageNumber)?.image
                      ? { ...p, image: hPagesByNum.get(p.pageNumber)?.image }
                      : p
                  ),
                };
              }),
            };
          });
        });
      });
    };

    if (status === 'authenticated' && user?.id) {
      const initAuthenticatedSpaces = async () => {
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          await OfflineQueue.flush().catch(() => ({ done: 0, failed: 0 }));
        }

        const cloudSpacesRaw = await StudySpaceService.loadSpaces(user.id).catch(() => [] as StudySpace[]);
        if (cancelled) return;

        const cloudMigrated = migrateLegacySpacesToUuid(cloudSpacesRaw || []);
        const cloudSpaces = cloudMigrated.spaces;

        const ownedIds = new Set<string>();
        for (const cs of cloudSpaces) {
          ownedIds.add(cs.id);
        }

        let list: StudySpace[] = [];
        let hasUnsyncedLocal = false;

        if (cloudSpaces.length > 0) {
          const localById = new Map((localSpaces || []).map((ls) => [ls.id, ls]));
          list = await Promise.all(
            cloudSpaces.map(async (cs) => {
              const ls = localById.get(cs.id);
              const pending = ls ? await OfflineQueue.hasPendingForSpace(cs.id).catch(() => false) : false;
              if (ls && pending) {
                hasUnsyncedLocal = true;
                return ls;
              }
              markDeskItemsSaved(cs.items, savedItemFingerprintsRef.current, cs.id);
              markDeskPagesSaved(cs.items, savedPageFingerprintsRef.current, cs.id);
              return cs;
            })
          );

          if (localSpaces && localSpaces.length > 0) {
            const existingIds = new Set(list.map((s) => s.id));
            for (const ls of localSpaces) {
              if (!ls.isEphemeralRoom && !existingIds.has(ls.id)) {
                const pending = await OfflineQueue.hasPendingForSpace(ls.id).catch(() => false);
                if (pending) {
                  ownedIds.add(ls.id);
                  list.push(ls);
                  hasUnsyncedLocal = true;
                }
              }
            }
          }
        } else if (localSpaces && localSpaces.length > 0) {
          list = [...localSpaces];
          for (const ls of list) {
            if (!ls.isEphemeralRoom) ownedIds.add(ls.id);
          }
          hasUnsyncedLocal = true;
        }

        ownedSpaceIdsRef.current = ownedIds;

        if (list.length > 0) {
          const targetId = resolveTargetSpaceId(list);
          hydrateAndApply(list, targetId);
          if (localSpaces && localSpaces.length > 0 && cloudSpaces.length === 0) {
            for (const s of localSpaces.filter((sp) => !sp.isEphemeralRoom)) {
              void StudySpaceService.saveSpace(s, user.id)
                .then(() =>
                  s.items.length > 0 ? StudySpaceService.upsertItems(s.id, s.items) : Promise.resolve()
                )
                .catch(() => {});
            }
          }
          if (hasUnsyncedLocal) {
            hasPendingLocalChangesRef.current = true;
          }
        } else {
          const { createDemoStudySpace } = await import('@/data/demoSpace');
          if (cancelled) return;
          const demoSpace = createDemoStudySpace(user.id);
          ownedSpaceIdsRef.current.add(demoSpace.id);
          const demoList = [demoSpace];
          const targetId = resolveTargetSpaceId(demoList);
          hydrateAndApply(demoList, targetId);
          StudySpaceService.saveSpace(demoSpace, user.id)
            .then(() =>
              demoSpace.items.length > 0
                ? StudySpaceService.upsertItems(demoSpace.id, demoSpace.items)
                : Promise.resolve()
            )
            .catch(() => {});
        }
      };

      void initAuthenticatedSpaces();
      return () => {
        cancelled = true;
      };
    }

    // Khi là khách (Guest)
    const rawGuestList = (localSpaces && localSpaces.length > 0) ? [...localSpaces] : [...INITIAL_SPACES];
    const guestList = StudySpaceService.purgeEmptySpaces(rawGuestList, localActiveId || undefined);
    const localOwnedIds = new Set<string>();
    for (const gs of guestList) {
      if (!gs.isEphemeralRoom) localOwnedIds.add(gs.id);
    }
    ownedSpaceIdsRef.current = localOwnedIds;
    const targetId = resolveTargetSpaceId(guestList);
    hydrateAndApply(guestList, targetId);

    return () => {
      cancelled = true;
    };
  }, [status, user?.id]);

  // Kiểm tra liên tục nếu URL thay đổi ?space=XYZ
  useEffect(() => {
    if (typeof window !== 'undefined' && isLoaded) {
      const params = new URLSearchParams(window.location.search);
      const urlSpaceId = params.get('space');
      if (urlSpaceId && spaces.some(s => s.id === urlSpaceId) && activeSpaceId !== urlSpaceId) {
        setActiveSpaceId(urlSpaceId);
      }
    }
  }, [isLoaded, spaces, activeSpaceId]);

  // Kiểm tra nếu có tài liệu Chợ vừa thêm cần mở trên bàn học
  useEffect(() => {
    if (isLoaded && activeSpaceId) {
      try {
        const pendingDocStr = localStorage.getItem('greenlearn_pending_market_item') || localStorage.getItem('vitudy_pending_market_item');
        if (pendingDocStr) {
          const pendingItem = JSON.parse(pendingDocStr);
          localStorage.removeItem('greenlearn_pending_market_item');
          localStorage.removeItem('vitudy_pending_market_item');
          if (pendingItem.type === 'exam' && pendingItem.examQuestions) {
            addExamSheet(pendingItem.title, pendingItem.examQuestions, 20);
          } else {
            addUploadedDocument(pendingItem.title, pendingItem.pages || [{ title: pendingItem.title, text: pendingItem.summary }]);
          }
        }
      } catch {
        // ignore
      }
    }
  }, [isLoaded, activeSpaceId]);

  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null);
  const saveStatusRef = useRef(saveStatus);
  saveStatusRef.current = saveStatus;
  const isLoadedRef = useRef(isLoaded);
  isLoadedRef.current = isLoaded;
  const statusRef = useRef(status);
  statusRef.current = status;
  const saveDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasPendingLocalChangesRef = useRef(false);
  const saveCurrentSpaceImmediatelyRef = useRef<
    ((options?: { spaceId?: string }) => Promise<boolean>) | null
  >(null);

  const persistSpaceToLocalStorage = useCallback((targetSpaceId?: string) => {
    if (!isLoadedRef.current || isMultiplayerGuestRef.current) return null;
    const currentSpaces = spacesRef.current;
    const currentActiveId = activeSpaceIdRef.current;
    const currentStrokes = strokesRef.current;
    const resolvedId = targetSpaceId || currentActiveId;
    const curSpace = currentSpaces.find(s => s.id === resolvedId) || (targetSpaceId ? undefined : currentSpaces[0]);
    if (!curSpace || curSpace.isEphemeralRoom) return null;

    try {
      const persistable = filterSpacesForPersistence(
        currentSpaces,
        activeGuestRoomIdRef.current,
        ownedSpaceIdsRef.current
      );
      saveSpacesToLocalStorageSafely(persistable);
    } catch {}

    try {
      if (
        resolvedId === currentActiveId &&
        currentActiveId !== activeGuestRoomIdRef.current &&
        !curSpace.isEphemeralRoom
      ) {
        localStorage.setItem('greenlearn_active_space_id', currentActiveId);
      }
      if (curSpace.id === currentActiveId) {
        localStorage.setItem(`greenlearn_strokes_${curSpace.id}`, JSON.stringify(currentStrokes));
      }
    } catch {}

    return { curSpace, currentStrokes };
  }, []);

  const saveCurrentSpaceImmediately = useCallback(async (options?: { spaceId?: string }): Promise<boolean> => {
    if (saveDebounceTimerRef.current) {
      clearTimeout(saveDebounceTimerRef.current);
      saveDebounceTimerRef.current = null;
    }
    hasPendingLocalChangesRef.current = false;

    if (!isLoadedRef.current) return false;
    // Guest trong phòng học nhóm tuyệt đối không tự ghi item của Host vào tài khoản / localStorage của mình
    if (isMultiplayerGuestRef.current) return true;

    const targetId = options?.spaceId || activeSpaceIdRef.current;
    const targetSpace = spacesRef.current.find(s => s.id === targetId);
    if (targetSpace?.isEphemeralRoom) return true;

    const persisted = persistSpaceToLocalStorage(options?.spaceId);
    if (!persisted) return false;
    const { curSpace, currentStrokes } = persisted;

    if (savedResetTimerRef.current) {
      clearTimeout(savedResetTimerRef.current);
      savedResetTimerRef.current = null;
    }

    const currentUserId = userIdRef.current;
    if (statusRef.current === 'authenticated' && currentUserId) {
      const changedItems = computeChangedDeskItems(
        curSpace.items,
        savedItemFingerprintsRef.current,
        curSpace.id
      );
      const skipPagesForItemIds = computeUnchangedPageItemIds(
        changedItems,
        savedPageFingerprintsRef.current,
        curSpace.id
      );
      const strokesToSave = curSpace.id === activeSpaceIdRef.current ? currentStrokes : [];

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        void StudySpaceService.enqueueOfflineSync(
          curSpace,
          changedItems,
          skipPagesForItemIds,
          strokesToSave,
          currentUserId
        );
        setSaveErrorMessage('Thiết bị đang ngoại tuyến');
        setSaveStatus('error');
        return false;
      }

      setSaveStatus('saving');
      setSaveErrorMessage(null);
      try {
        // Ghi tuần tự theo cây phụ thuộc khóa ngoại: study_spaces -> desk_documents (+ pages) -> threads & strokes
        await StudySpaceService.saveSpace(curSpace, currentUserId);
        if (changedItems.length > 0) {
          await StudySpaceService.upsertItems(curSpace.id, changedItems, { skipPagesForItemIds });
        }
        await Promise.all([
          curSpace.threads && curSpace.threads.length > 0
            ? StudySpaceService.saveThreads(curSpace.id, curSpace.threads)
            : Promise.resolve(),
          strokesToSave.length > 0
            ? StudySpaceService.saveStrokes(curSpace.id, strokesToSave, currentUserId)
            : Promise.resolve(),
        ]);

        markDeskItemsSaved(curSpace.items, savedItemFingerprintsRef.current, curSpace.id);
        markDeskPagesSaved(curSpace.items, savedPageFingerprintsRef.current, curSpace.id);
        void OfflineQueue.clearForSpace(curSpace.id);
        setSaveErrorMessage(null);
        setSaveStatus('saved');
        savedResetTimerRef.current = setTimeout(() => {
          setSaveStatus(prev => (prev === 'saved' ? 'idle' : prev));
        }, 2500);
        return true;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Lỗi lưu dữ liệu lên Cloud';
        console.warn('Lỗi lưu cloud:', err);
        void StudySpaceService.enqueueOfflineSync(
          curSpace,
          changedItems,
          skipPagesForItemIds,
          strokesToSave,
          currentUserId
        );
        setSaveErrorMessage(errMsg);
        setSaveStatus('error');
        return false;
      }
    } else {
      setSaveErrorMessage(null);
      setSaveStatus('saved');
      savedResetTimerRef.current = setTimeout(() => {
        setSaveStatus(prev => (prev === 'saved' ? 'idle' : prev));
      }, 2000);
      return true;
    }
  }, [persistSpaceToLocalStorage]);

  saveCurrentSpaceImmediatelyRef.current = saveCurrentSpaceImmediately;

  // Save spaces to localStorage & Supabase Cloud (chỉ lưu sau khi isLoaded === true để tránh ghi đè)
  useEffect(() => {
    if (!isLoaded) return;
    hasPendingLocalChangesRef.current = true;
    if (saveDebounceTimerRef.current) {
      clearTimeout(saveDebounceTimerRef.current);
    }
    saveDebounceTimerRef.current = setTimeout(() => {
      saveDebounceTimerRef.current = null;
      void saveCurrentSpaceImmediately();
    }, 600);
    return () => {
      if (saveDebounceTimerRef.current) {
        clearTimeout(saveDebounceTimerRef.current);
        saveDebounceTimerRef.current = null;
      }
    };
  }, [spaces, strokes, saveCurrentSpaceImmediately, isLoaded]);

  // Flush dữ liệu khi người dùng ẩn tab, đóng trang hoặc tải lại (tránh mất thay đổi trong cửa sổ debounce 600ms)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const flushBeforeLeave = () => {
      if (!isLoadedRef.current) return;
      persistSpaceToLocalStorage();
      if (hasPendingLocalChangesRef.current || saveStatusRef.current === 'error') {
        void saveCurrentSpaceImmediatelyRef.current?.();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushBeforeLeave();
      }
    };

    window.addEventListener('pagehide', flushBeforeLeave);
    window.addEventListener('beforeunload', flushBeforeLeave);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('pagehide', flushBeforeLeave);
      window.removeEventListener('beforeunload', flushBeforeLeave);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (savedResetTimerRef.current) {
        clearTimeout(savedResetTimerRef.current);
        savedResetTimerRef.current = null;
      }
    };
  }, [persistSpaceToLocalStorage]);

  const activeSpace = spaces.find(s => s.id === activeSpaceId) || spaces[0];

  const triggerExternalHighlight = useCallback((itemId: string) => {
    setExternalHighlightIds((prev) => (prev.includes(itemId) ? prev : [...prev, itemId]));
    setTimeout(() => {
      setExternalHighlightIds((prev) => prev.filter((id) => id !== itemId));
    }, 2500);
  }, []);

  useDeskRealtimeSync({
    enabled:
      isLoaded &&
      status === 'authenticated' &&
      Boolean(user?.id) &&
      !isGuestSessionNow,
    spaceId: activeSpaceId,
    selectedItemIdRef,
    getExistingItem: (itemId) => {
      const cur = spacesRef.current.find((s) => s.id === activeSpaceId);
      return cur?.items.find((it) => it.id === itemId);
    },
    onRemoteUpsert: (remoteItem) => {
      let spaceMap = savedItemFingerprintsRef.current.get(activeSpaceId);
      if (!spaceMap) {
        spaceMap = new Map<string, string>();
        savedItemFingerprintsRef.current.set(activeSpaceId, spaceMap);
      }
      spaceMap.set(remoteItem.id, getDeskItemFingerprint(remoteItem, activeSpaceId));

      setSpaces((prev) =>
        prev.map((s) => {
          if (s.id !== activeSpaceId) return s;
          const exists = s.items.some((it) => it.id === remoteItem.id);
          return {
            ...s,
            items: exists
              ? s.items.map((it) => (it.id === remoteItem.id ? remoteItem : it))
              : [...s.items, remoteItem],
          };
        })
      );
      setMaxZIndex((prev) => Math.max(prev, remoteItem.zIndex || 0));
      triggerExternalHighlight(remoteItem.id);
    },
    onRemoteDelete: (itemId) => {
      const spaceMap = savedItemFingerprintsRef.current.get(activeSpaceId);
      if (spaceMap) {
        spaceMap.delete(itemId);
      }
      setSpaces((prev) =>
        prev.map((s) =>
          s.id === activeSpaceId
            ? { ...s, items: s.items.filter((it) => it.id !== itemId) }
            : s
        )
      );
    },
  });

  const switchSpace = (spaceId: string) => {
    if (spaces.some(s => s.id === spaceId)) {
      const prevSpaceId = activeSpaceIdRef.current;
      if (prevSpaceId && prevSpaceId !== spaceId && isLoadedRef.current) {
        persistSpaceToLocalStorage(prevSpaceId);
        if (hasPendingLocalChangesRef.current || saveStatusRef.current === 'error') {
          void saveCurrentSpaceImmediately({ spaceId: prevSpaceId });
        }
      }

      const nowIso = new Date().toISOString();
      setActiveSpaceId(spaceId);
      setSelectedItemId(null);
      resetView();
      setSpaces(prev => {
        const next = prev.map(s => (s.id === spaceId ? { ...s, lastOpenedAt: nowIso } : s));
        try {
          const persistable = filterSpacesForPersistence(
            next,
            activeGuestRoomIdRef.current,
            ownedSpaceIdsRef.current
          );
          saveSpacesToLocalStorageSafely(persistable);
          if (spaceId !== activeGuestRoomIdRef.current) {
            localStorage.setItem('greenlearn_active_space_id', spaceId);
          }
        } catch {
          // ignore
        }
        return next;
      });
    }
  };

  const createSpace = (name: string, subject: string) => {
    const newSpaceId = createUuid();
    ownedSpaceIdsRef.current.add(newSpaceId);
    const nowIso = new Date().toISOString();
    const newSpace: StudySpace = {
      id: newSpaceId,
      name,
      subject,
      description: `Không gian học tập bộ môn ${subject}`,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastOpenedAt: nowIso,
      items: []
    };
    if (status === 'authenticated' && user?.id) {
      StudySpaceService.saveSpace(newSpace, user.id).catch(() => {});
    }
    setSpaces(prev => {
      const next = [...prev, newSpace];
      try {
        saveSpacesToLocalStorageSafely(
          filterSpacesForPersistence(next, activeGuestRoomIdRef.current, ownedSpaceIdsRef.current)
        );
        localStorage.setItem('greenlearn_active_space_id', newSpace.id);
      } catch {
        // ignore
      }
      return next;
    });
    setActiveSpaceId(newSpace.id);
  };

  const createSpaceFromTemplate = (templateType: 'blank' | 'midterm' | 'curriculum_exam' | 'group_study', customName?: string): string => {
    const newSpaceId = createUuid();
    ownedSpaceIdsRef.current.add(newSpaceId);
    let name = customName || 'Bàn học mới';
    let subject = 'Học tập';
    let items: DeskItem[] = [];

    if (templateType === 'blank') {
      name = customName || 'Bàn học trống';
      subject = 'Tự do';
      items = [];
    } else if (templateType === 'midterm') {
      name = customName || 'Ôn thi giữa kỳ';
      subject = 'Ôn tập';
      items = [
        {
          id: createUuid(),
          type: 'book',
          title: 'Giáo trình Ôn Thi Giữa Kỳ',
          x: 160,
          y: 80,
          rotation: 0,
          scale: 1,
          zIndex: 10,
          pageCount: 4,
          currentPageIndex: 0,
          colorTheme: '#5c3920',
          isBinder: false,
          pages: [
            {
              id: createUuid(),
              pageNumber: 1,
              title: 'Chương 1: Trọng tâm lý thuyết',
              text: 'Tổng hợp các định lý, công thức và bài toán điển hình trong đề thi giữa kỳ.\n\n• Định nghĩa và điều kiện áp dụng\n• Các bước biến đổi và ví dụ minh họa'
            },
            {
              id: createUuid(),
              pageNumber: 2,
              title: 'Chương 2: Dạng bài tập tính toán',
              text: 'Phương pháp giải nhanh trắc nghiệm và tự luận các dạng bài thường gặp.'
            }
          ]
        },
        {
          id: createUuid(),
          type: 'sticky_note',
          title: 'Ghi chú ôn thi',
          x: 1120,
          y: 100,
          rotation: 0,
          scale: 1,
          zIndex: 15,
          pageCount: 1,
          currentPageIndex: 0,
          stickyColor: '#fef08a',
          stickyText: 'Lưu ý ôn kỹ: Nhớ giải lại các bài tập trắc nghiệm mẫu trước ngày thi!',
          pages: []
        }
      ];
    } else if (templateType === 'curriculum_exam') {
      name = customName || 'Giáo trình + đề thi';
      subject = 'Luyện đề';
      items = [
        {
          id: createUuid(),
          type: 'paper',
          title: 'Tờ Tóm Tắt Giáo Trình',
          x: 140,
          y: 80,
          rotation: 0,
          scale: 1,
          zIndex: 11,
          pageCount: 1,
          currentPageIndex: 0,
          colorTheme: '#047857',
          isBinder: false,
          pages: [
            {
              id: createUuid(),
              pageNumber: 1,
              title: 'Tóm Tắt Giáo Trình',
              text: 'Các công thức cốt lõi và định nghĩa trọng tâm cần tra cứu nhanh khi giải đề.'
            }
          ]
        },
        {
          id: createUuid(),
          type: 'paper',
          title: 'Đề Thi Thử Tốt Nghiệp & Học Phần',
          x: 640,
          y: 80,
          rotation: 0,
          scale: 1,
          zIndex: 12,
          pageCount: 1,
          currentPageIndex: 0,
          colorTheme: '#0284c7',
          isBinder: false,
          pages: [
            {
              id: createUuid(),
              pageNumber: 1,
              title: 'Đề Thi Thử',
              text: 'Câu 1: Cho hàm số f(x). Khẳng định nào sau đây đúng?\nA. Đạo hàm bằng 0 tại cực trị\nB. f(x) luôn đồng biến\nC. f(x) không liên tục'
            }
          ]
        },
        {
          id: createUuid(),
          type: 'sticky_note',
          title: 'Nháp làm bài',
          x: 1100,
          y: 120,
          rotation: 0,
          scale: 1,
          zIndex: 15,
          pageCount: 1,
          currentPageIndex: 0,
          stickyColor: '#fef08a',
          stickyText: 'Bấm nút STudy trên tờ đề thi để tự động chấm điểm và xem lời giải chi tiết!',
          pages: []
        }
      ];
    } else if (templateType === 'group_study') {
      name = customName || 'Học nhóm';
      subject = 'Học nhóm';
      items = [
        {
          id: createUuid(),
          type: 'book',
          title: 'Tài Liệu Thảo Luận Nhóm',
          x: 160,
          y: 80,
          rotation: 0,
          scale: 1,
          zIndex: 10,
          pageCount: 4,
          currentPageIndex: 0,
          colorTheme: '#5c3920',
          isBinder: false,
          pages: [
            {
              id: createUuid(),
              pageNumber: 1,
              title: 'Chương 1: Đề tài nghiên cứu nhóm',
              text: 'Phân công nhiệm vụ nhóm:\n• Bạn 1: Đọc và tóm tắt lý thuyết\n• Bạn 2: Thu thập dữ liệu và lập trình mô hình\n• Bạn 3: Thiết kế slide thuyết trình'
            }
          ]
        },
        {
          id: createUuid(),
          type: 'sticky_note',
          title: 'Ý kiến bạn A',
          x: 1120,
          y: 100,
          rotation: 0,
          scale: 1,
          zIndex: 15,
          pageCount: 1,
          currentPageIndex: 0,
          stickyColor: '#fed7aa',
          stickyText: 'Đã hoàn thành phần phân tích dữ liệu, mọi người xem lại nhé!',
          pages: []
        }
      ];
    }

    const nowIso = new Date().toISOString();
    const newSpace: StudySpace = {
      id: newSpaceId,
      name,
      subject,
      description: `Bàn học ${name}`,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastOpenedAt: nowIso,
      items
    };

    if (status === 'authenticated' && user?.id) {
      StudySpaceService.saveSpace(newSpace, user.id)
        .then(() =>
          newSpace.items.length > 0
            ? StudySpaceService.upsertItems(newSpace.id, newSpace.items)
            : Promise.resolve()
        )
        .catch(() => {});
    }
    try {
      const updatedSpaces = [...spaces, newSpace];
      saveSpacesToLocalStorageSafely(
        filterSpacesForPersistence(updatedSpaces, activeGuestRoomIdRef.current, ownedSpaceIdsRef.current)
      );
      localStorage.setItem('greenlearn_active_space_id', newSpaceId);
    } catch {
      // ignore
    }
    setSpaces(prev => [...prev, newSpace]);
    setActiveSpaceId(newSpace.id);
    resetView();
    return newSpaceId;
  };

  // Batch delete spaces (supporting multi-selection)
  const deleteSpaces = useCallback(async (spaceIds: string[]): Promise<boolean> => {
    if (!spaceIds || spaceIds.length === 0) return false;

    const idSet = new Set(spaceIds);
    const remaining = spaces.filter(s => !idSet.has(s.id));

    let nextSpaces = remaining;
    if (nextSpaces.length === 0) {
      const fallbackSpace: StudySpace = {
        id: createUuid(),
        name: 'Bàn học cá nhân',
        subject: 'Toán học & Khoa học',
        description: 'Bàn học mới được tạo tự động',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastOpenedAt: new Date().toISOString(),
        items: []
      };
      nextSpaces = [fallbackSpace];
    }

    let nextActiveId = activeSpaceId;
    if (idSet.has(activeSpaceId)) {
      nextActiveId = nextSpaces[0].id;
      setActiveSpaceId(nextActiveId);
    }

    setSpaces(nextSpaces);

    try {
      saveSpacesToLocalStorageSafely(
        filterSpacesForPersistence(nextSpaces, activeGuestRoomIdRef.current, ownedSpaceIdsRef.current)
      );
      if (nextActiveId !== activeGuestRoomIdRef.current) {
        localStorage.setItem('greenlearn_active_space_id', nextActiveId);
      }
      spaceIds.forEach(id => {
        localStorage.removeItem(`greenlearn_strokes_${id}`);
      });
    } catch (err) {}

    if (status === 'authenticated' && user?.id) {
      const ephemeralIds = new Set(
        spaces.filter(s => s.isEphemeralRoom).map(s => s.id)
      );
      for (const id of spaceIds) {
        if (ephemeralIds.has(id)) continue;
        try {
          await StudySpaceService.deleteSpace(id);
        } catch (err) {
          console.warn('Lỗi xóa bàn học trên cloud:', id, err);
        }
      }
    }

    return true;
  }, [spaces, activeSpaceId, status, user]);

  // Rename a study space
  const renameSpace = useCallback(async (spaceId: string, newName: string): Promise<boolean> => {
    const trimmed = newName.trim();
    if (!trimmed || !spaceId) return false;
    if (spacesRef.current.some(s => s.id === spaceId && s.isEphemeralRoom)) {
      return false;
    }

    const nowIso = new Date().toISOString();

    setSpaces(prev => {
      const next = prev.map(s => {
        if (s.id !== spaceId) return s;
        return {
          ...s,
          name: trimmed,
          updatedAt: nowIso,
        };
      });
      try {
        saveSpacesToLocalStorageSafely(
          filterSpacesForPersistence(next, activeGuestRoomIdRef.current, ownedSpaceIdsRef.current)
        );
      } catch (err) {}
      return next;
    });

    if (status === 'authenticated' && user?.id) {
      try {
        await StudySpaceService.renameSpace(spaceId, trimmed, user.id);
      } catch (err) {
        console.warn('Lỗi renameSpace trên cloud:', spaceId, err);
      }
    }

    return true;
  }, [status, user]);

  const panBy = (dx: number, dy: number) => {
    if (focusedItemId) {
      triggerFocusNotice();
      return;
    }
    if (isPanLocked) return;
    setTransform(prev => ({
      ...prev,
      x: Math.round(prev.x + dx),
      y: Math.round(prev.y + dy)
    }));
  };

  const zoomBy = (factor: number, originX?: number, originY?: number) => {
    setTransform(prev => {
      const newScale = Math.min(Math.max(Number((prev.scale * factor).toFixed(3)), 0.4), 2.5);
      if (Math.abs(newScale - prev.scale) < 0.0005) return prev;
      if (originX === undefined || originY === undefined) {
        return { ...prev, scale: newScale };
      }
      // Zoom centered on pointer with pixel-grid integer snapping
      const scaleChange = newScale / prev.scale;
      const newX = Math.round(originX - (originX - prev.x) * scaleChange);
      const newY = Math.round(originY - (originY - prev.y) * scaleChange);
      return { x: newX, y: newY, scale: newScale };
    });
  };

  const rotateDeskBy = (deltaDegrees: number, originX?: number, originY?: number) => {
    if (focusedItemId) {
      triggerFocusNotice();
      return;
    }
    if (isPanLocked) return;
    setTransform(prev => {
      const curRot = prev.rotation || 0;
      let newRot = curRot + deltaDegrees;

      // Normalize to (-180, 180]
      while (newRot > 180) newRot -= 360;
      while (newRot <= -180) newRot += 360;

      // Magnetic snap to 0 if within +/- 2.5 degrees
      if (Math.abs(newRot) < 2.5) {
        newRot = 0;
      }

      const effectiveDelta = newRot - curRot;
      if (Math.abs(effectiveDelta) < 0.0001) {
        return { ...prev, rotation: newRot };
      }

      // Pivot around given origin or window center
      const cx = originX !== undefined ? originX : (typeof window !== 'undefined' ? window.innerWidth / 2 : 0);
      const cy = originY !== undefined ? originY : (typeof window !== 'undefined' ? window.innerHeight / 2 : 0);

      const vx = cx - prev.x;
      const vy = cy - prev.y;
      const rad = (effectiveDelta * Math.PI) / 180;

      const unrotVx = vx * Math.cos(rad) - vy * Math.sin(rad);
      const unrotVy = vx * Math.sin(rad) + vy * Math.cos(rad);

      const newX = Math.round(cx - unrotVx);
      const newY = Math.round(cy - unrotVy);

      return {
        ...prev,
        x: newX,
        y: newY,
        rotation: Number(newRot.toFixed(2))
      };
    });
  };

  const resetDeskRotation = () => {
    setTransform(prev => {
      if (!prev.rotation) return prev;
      const curRot = prev.rotation;
      const effectiveDelta = -curRot;
      const cx = typeof window !== 'undefined' ? window.innerWidth / 2 : 0;
      const cy = typeof window !== 'undefined' ? window.innerHeight / 2 : 0;
      const vx = cx - prev.x;
      const vy = cy - prev.y;
      const rad = (effectiveDelta * Math.PI) / 180;
      const unrotVx = vx * Math.cos(rad) - vy * Math.sin(rad);
      const unrotVy = vx * Math.sin(rad) + vy * Math.cos(rad);
      return {
        ...prev,
        x: Math.round(cx - unrotVx),
        y: Math.round(cy - unrotVy),
        rotation: 0
      };
    });
  };

  const resetView = () => {
    setTransform(DEFAULT_TRANSFORM);
  };

  const selectItem = (id: string | null) => {
    setSelectedItemId(id);
    if (id) bringToFront(id);
  };

  const bringToFront = (id: string) => {
    setMaxZIndex(prev => {
      const nextZ = prev + 1;
      setSpaces(sList =>
        sList.map(s => {
          if (s.id !== activeSpaceId) return s;
          return {
            ...s,
            items: s.items.map(item => (item.id === id ? { ...item, zIndex: nextZ } : item))
          };
        })
      );
      return nextZ;
    });
  };

  const updateItemPosition = (id: string, x: number, y: number) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item => (item.id === id ? { ...item, x, y } : item))
        };
      })
    );
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'ITEM_MOVE', payload: { id, x, y } });
    }
  };

  const updateDeskItem = (id: string, patch: Partial<DeskItem>) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          updatedAt: new Date().toISOString(),
          items: s.items.map(item => (item.id === id ? { ...item, ...patch } : item))
        };
      })
    );
  };

  const updateItemDimensions = (id: string, width: number, height: number) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item => (item.id === id ? { ...item, width, height } : item))
        };
      })
    );
  };

  const updateItemTitle = (id: string, newTitle: string) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id ? { ...item, title: normalizeNFC(newTitle) } : item
          )
        };
      })
    );
  };

  const updateStickyNoteText = (id: string, text: string) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    const normalized = text.normalize('NFC');
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id ? { ...item, stickyText: normalized } : item
          )
        };
      })
    );
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({
        type: 'UPDATE_ITEM_TEXT',
        payload: { id, text: normalized }
      });
    }
  };

  const updateStickyNoteColor = (id: string, color: string) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id ? { ...item, stickyColor: color } : item
          )
        };
      })
    );
  };

  const updateBookCoverColor = (id: string, color: string) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id ? { ...item, coverColor: color } : item
          )
        };
      })
    );
  };

  const updateStickyNoteTextAlign = (id: string, align: 'left' | 'center' | 'right') => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id ? { ...item, textAlign: align } : item
          )
        };
      })
    );
  };

  const updateStickyNoteIsBold = (id: string, isBold: boolean) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id ? { ...item, isBold } : item
          )
        };
      })
    );
  };

  // Convert a loose paper sheet into a bound book with a leather cover
  const convertPaperToBook = (paperId: string, coverColor = 'brown') => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item => {
            if (item.id !== paperId) return item;
            return {
              ...item,
              type: 'book' as const,
              coverColor,
              colorTheme: coverColor
            };
          })
        };
      })
    );
  };

  const addMarketItemToSpace = (spaceId: string, marketItem: any) => {
    let newItem: DeskItem;
    if (marketItem.type === 'exam' && marketItem.examQuestions && marketItem.examQuestions.length > 0) {
      newItem = {
        id: createUuid(),
        type: 'paper',
        title: normalizeNFC(marketItem.title),
        x: 380 + Math.random() * 40,
        y: 160 + Math.random() * 40,
        rotation: 0,
        scale: 1,
        zIndex: maxZIndex + 2,
        pageCount: 1,
        currentPageIndex: 0,
        isExamSheet: true,
        stickyColor: '#bae6fd',
        width: 380,
        height: 490,
        examData: {
          timeLimitMinutes: 20,
          remainingSeconds: 20 * 60,
          questions: marketItem.examQuestions,
          userAnswers: {},
          isGraded: false,
          totalQuestions: marketItem.examQuestions.length
        },
        pages: [
          {
            id: createUuid(),
            pageNumber: 1,
            title: normalizeNFC(marketItem.title),
            text: normalizeNFC(`${marketItem.summary || ''}\n\n${marketItem.previewText || ''}`)
          }
        ]
      };
    } else {
      const isBook = marketItem.type === 'book';
      const rawPages = marketItem.pages && marketItem.pages.length > 0
        ? marketItem.pages
        : [
            {
              title: marketItem.title,
              text: `${marketItem.summary || ''}\n\n${marketItem.previewText || ''}\n\n[Tài liệu đã mở từ tác giả ${marketItem.author || 'GreenLearn'}]`
            }
          ];
      
      const pages: PageContent[] = rawPages.map((p: any, idx: number) => ({
        id: createUuid(),
        pageNumber: idx + 1,
        title: normalizeNFC(p.title || `Trang ${idx + 1}`),
        text: normalizeNFC(p.text || ''),
        image: p.image
      }));

      newItem = {
        id: createUuid(),
        type: isBook ? 'book' : 'paper',
        title: normalizeNFC(marketItem.title),
        x: 320 + Math.random() * 60,
        y: 180 + Math.random() * 40,
        rotation: 0,
        scale: 1,
        zIndex: maxZIndex + 1,
        pageCount: pages.length,
        currentPageIndex: 0,
        pages,
        colorTheme: isBook ? '#15803D' : '#16A34A'
      };
    }

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== spaceId) return s;
        return {
          ...s,
          lastOpenedAt: new Date().toISOString(),
          items: [...s.items, newItem]
        };
      })
    );

    setActiveSpaceId(spaceId);
  };

  const tidyUpDesk = () => {
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;

        const books = s.items.filter(i => i.type === 'book');
        const papers = s.items.filter(i => i.type === 'paper');
        const notes = s.items.filter(i => i.type === 'sticky_note');
        const others = s.items.filter(i => i.type !== 'book' && i.type !== 'paper' && i.type !== 'sticky_note');

        // Central Book(s)
        let bookOffset = 0;
        const arrangedBooks = books.map(b => {
          const item = { ...b, x: 120 + bookOffset, y: 80, rotation: 0 };
          bookOffset += 1020;
          return item;
        });

        // Papers on the right
        let paperOffsetY = 80;
        const arrangedPapers = papers.map(p => {
          const item = { ...p, x: 1160, y: paperOffsetY, rotation: 0 };
          paperOffsetY += 520;
          return item;
        });

        // Sticky Notes placed neatly on the left in a 2-column grid
        let noteOffsetY = 80;
        const arrangedNotes = notes.map((n, idx) => {
          const col = idx % 2;
          const row = Math.floor(idx / 2);
          const item = {
            ...n,
            x: -160 - (col * 240),
            y: noteOffsetY + (row * 220),
            rotation: 0
          };
          return item;
        });

        return {
          ...s,
          items: [...arrangedBooks, ...arrangedPapers, ...arrangedNotes, ...others]
        };
      })
    );

    // Center camera comfortably
    setTransform({
      x: 350,
      y: 120,
      scale: 0.72
    });
  };

  const fitAllToScreen = () => {
    const items = activeSpace.items;
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const winH = typeof window !== 'undefined' ? (window.visualViewport ? window.visualViewport.height : window.innerHeight) : 800;

    if (items.length === 0) {
      setTransform({
        x: Math.round(winW / 2),
        y: Math.round(winH / 2),
        scale: 1,
        rotation: 0
      });
      return;
    }

    const minX = Math.min(...items.map(i => i.x));
    const maxX = Math.max(...items.map(i => i.x + (i.type === 'book' ? (i.width || 980) : i.type === 'paper' ? (i.width || 480) : (i.width || 240))));
    const minY = Math.min(...items.map(i => i.y));
    const maxY = Math.max(...items.map(i => i.y + (i.type === 'book' ? (i.height || 640) : i.type === 'paper' ? (i.height || 640) : (i.height || 220))));

    const contentW = Math.max(maxX - minX, 320);
    const contentH = Math.max(maxY - minY, 240);

    // Responsive padding based on viewport dimensions
    const padX = winW < 640 ? 20 : winW < 1024 ? 40 : 100;
    const padY = winH < 640 ? 30 : winH < 1024 ? 50 : 100;

    const availW = Math.max(winW - padX * 2, 200);
    const availH = Math.max(winH - padY * 2, 200);

    const scale = Math.min(availW / contentW, availH / contentH, 1.0);
    const clampedScale = Math.max(0.25, Math.min(scale, 1.0));

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    setTransform({
      x: Math.round(winW / 2 - cx * clampedScale),
      y: Math.round(winH / 2 - cy * clampedScale),
      scale: clampedScale,
      rotation: 0
    });
  };

  const updateItemRotation = (id: string, deltaAngle: number) => {
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id ? { ...item, rotation: (item.rotation + deltaAngle) % 360 } : item
          )
        };
      })
    );
  };

  const setItemRotation = (id: string, rotation: number) => {
    const normalized = ((rotation % 360) + 360) % 360;
    const finalRot = normalized > 180 ? normalized - 360 : normalized;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id ? { ...item, rotation: finalRot } : item
          )
        };
      })
    );
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'ITEM_ROTATE', payload: { id, rotation: finalRot } });
    }
  };

  const turnBookPage = (id: string, direction: 'prev' | 'next', maxPages?: number) => {
    let nextIndex = 0;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item => {
            if (item.id !== id) return item;
            // For a book spread, turn 2 pages at a time (0, 2, 4, ...)
            const step = item.type === 'book' ? 2 : 1;
            const total = maxPages !== undefined ? maxPages : item.pageCount;
            const limit = Math.max(0, total - 1);
            nextIndex = direction === 'next' 
              ? Math.min(item.currentPageIndex + step, limit)
              : Math.max(item.currentPageIndex - step, 0);
            return { ...item, currentPageIndex: nextIndex };
          })
        };
      })
    );
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'PAGE_TURN', payload: { id, pageIndex: nextIndex } });
    }
    const targetItem = spacesRef.current
      .find(s => s.id === activeSpaceId)
      ?.items.find(it => it.id === id);
    if (targetItem) {
      requestVisiblePagesForItem({ ...targetItem, currentPageIndex: nextIndex });
    }
  };

  const setBookPage = (id: string, pageIndex: number) => {
    let clampedIndex = pageIndex;
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item => {
            if (item.id !== id) return item;
            const targetPage = Math.min(Math.max(0, pageIndex), (item.pageCount || 1) - 1);
            clampedIndex = targetPage;
            return { ...item, currentPageIndex: targetPage };
          })
        };
      })
    );
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'PAGE_TURN', payload: { id, pageIndex } });
    }
    const targetItem = spacesRef.current
      .find(s => s.id === activeSpaceId)
      ?.items.find(it => it.id === id);
    if (targetItem) {
      requestVisiblePagesForItem({ ...targetItem, currentPageIndex: clampedIndex });
    }
  };

  // Combine non-destructive binder merging
  const combineIntoBinder = (targetId: string, draggedId: string): boolean => {
    if (targetId === draggedId) return false;
    if (!isApplyingRemoteAction.current && isViewerSession()) return false;

    const targetItem = activeSpace.items.find(i => i.id === targetId);
    const draggedItem = activeSpace.items.find(i => i.id === draggedId);
    if (!targetItem || !draggedItem) return false;

    // Convert dragged item's pages into target item's pages
    const newPages: PageContent[] = [
      ...targetItem.pages,
      ...draggedItem.pages.map((p, idx) => ({
        ...p,
        id: createUuid(),
        pageNumber: targetItem.pages.length + idx + 1
      }))
    ];

    const totalPages = newPages.length;
    // CRITICAL: A book with coverColor or item.type === 'book' ALWAYS remains a book!
    const isCoverBook = targetItem.type === 'book' || !!targetItem.coverColor;
    const newType = isCoverBook ? ('book' as const) : (totalPages >= 5 ? ('book' as const) : targetItem.type);

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items
            .filter(i => i.id !== draggedId)
            .map(i => {
              if (i.id !== targetId) return i;
              return {
                ...i,
                type: newType,
                title: isCoverBook ? i.title : (i.isBinder ? i.title : `Sổ tổng hợp: ${i.title}`),
                isBinder: true,
                pageCount: totalPages,
                pages: newPages,
                width: isCoverBook || newType === 'book' ? 980 : (i.width || 480),
                height: isCoverBook || newType === 'book' ? 640 : (i.height || 640),
                sourceDocuments: [
                  ...(i.sourceDocuments || [{ id: i.id, title: i.title, pageCount: i.pageCount }]),
                  { id: draggedItem.id, title: draggedItem.title, pageCount: draggedItem.pageCount }
                ]
              };
            })
        };
      })
    );
    return true;
  };

  // Detach a page from a book/binder and place it as a single paper sheet on the desk
  const detachPageFromBinder = (bookId: string, pageIndex: number) => {
    const book = activeSpace.items.find(i => i.id === bookId);
    if (!book || book.pages.length === 0) return;

    const actualIndex = Math.min(Math.max(0, pageIndex), book.pages.length - 1);
    const detachedPage = book.pages[actualIndex];
    if (!detachedPage) return;

    // Remaining pages re-indexed
    const remainingPages = book.pages
      .filter((_, idx) => idx !== actualIndex)
      .map((p, idx) => ({ ...p, pageNumber: idx + 1 }));

    const newPaperSheet: DeskItem = {
      id: createUuid(),
      type: 'paper',
      title: detachedPage.title || `Trích từ: ${book.title} (Trang ${detachedPage.pageNumber})`,
      x: book.x + 380,
      y: book.y + 20,
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 2,
      pageCount: 1,
      currentPageIndex: 0,
      colorTheme: book.colorTheme,
      pages: [{ ...detachedPage, pageNumber: 1 }]
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: [
            ...s.items.map(item => {
              if (item.id !== bookId) return item;
              const nextCount = remainingPages.length;
              // CRITICAL FIX: A book with coverColor or item.type === 'book' ALWAYS remains a book!
              // NEVER downgrade to 'paper' when pages are detached!
              const isCoverBook = item.type === 'book' || !!item.coverColor;
              return {
                ...item,
                type: isCoverBook ? ('book' as const) : (nextCount < 5 ? ('paper' as const) : ('book' as const)),
                pageCount: nextCount,
                currentPageIndex: Math.min(item.currentPageIndex, Math.max(0, nextCount - 1)),
                pages: remainingPages
              };
            }),
            newPaperSheet
          ]
        };
      })
    );
  };

  const addPageToBook = (bookId: string, pageData?: { title?: string; text?: string; image?: string }): string => {
    const pageId = createUuid();
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item => {
            if (item.id !== bookId) return item;
            const newIndex = item.pages.length + 1;
            const newPage: PageContent = {
              id: pageId,
              pageNumber: newIndex,
              title: normalizeNFC(pageData?.title || `Trang ${newIndex}`),
              text: normalizeNFC(pageData?.text || '')
            };
            const updatedPages = [...item.pages, newPage];
            return {
              ...item,
              pageCount: updatedPages.length,
              pages: updatedPages
            };
          })
        };
      })
    );
    return pageId;
  };

  const addStickyNote = (text = '', x?: number, y?: number, color = '#fef08a', width?: number, height?: number): string => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return '';
    const noteId = createUuid();
    const w = width || 220;
    const h = height || 200;

    let targetX = x;
    let targetY = y;

    if (targetX === undefined || targetY === undefined) {
      const viewW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const viewH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const curScale = transform.scale || 1;
      const centerX = (-transform.x + (viewW / 2)) / curScale - (w / 2);
      const centerY = (-transform.y + (viewH / 2)) / curScale - (h / 2);
      const jitterX = Math.round(Math.random() * 40 - 20);
      const jitterY = Math.round(Math.random() * 40 - 20);
      targetX = Math.round(centerX + jitterX);
      targetY = Math.round(centerY + jitterY);
    }

    const newNote: DeskItem = {
      id: noteId,
      type: 'sticky_note',
      title: 'Ghi chú',
      x: targetX,
      y: targetY,
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 1,
      pageCount: 1,
      currentPageIndex: 0,
      stickyColor: color,
      stickyText: normalizeNFC(text),
      pages: [],
      width: w,
      height: h
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, newNote] };
      })
    );
    setSelectedItemId(noteId);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'ADD_ITEM', payload: { item: newNote } });
    }
    return noteId;
  };

  const addCodeBlock = (snippet = '', x?: number, y?: number, language = 'javascript'): string => {
    const codeId = createUuid();
    const w = 480;
    const h = 200;

    let targetX = x;
    let targetY = y;
    if (targetX === undefined || targetY === undefined) {
      const viewW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const viewH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const curScale = transform.scale || 1;
      targetX = Math.round((-transform.x + (viewW / 2)) / curScale - (w / 2));
      targetY = Math.round((-transform.y + (viewH / 2)) / curScale - (h / 2));
    }

    const defaultCode = snippet || 'print screen\nhello;';
    const newCodeItem: DeskItem = {
      id: codeId,
      type: 'code_block',
      title: 'Code block',
      x: targetX,
      y: targetY,
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 1,
      pageCount: 1,
      currentPageIndex: 0,
      pages: [],
      codeSnippet: defaultCode,
      codeLanguage: language,
      width: w,
      height: h
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, newCodeItem] };
      })
    );
    setSelectedItemId(codeId);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'ADD_ITEM', payload: { item: newCodeItem } });
    }
    return codeId;
  };

  const addMindMapNode = (text = '', x?: number, y?: number, parentId?: string, color = '#a855f7'): string => {
    const mindId = createUuid();
    const w = 240;
    const h = 64;

    let targetX = x;
    let targetY = y;
    if (targetX === undefined || targetY === undefined) {
      const viewW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const viewH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const curScale = transform.scale || 1;
      targetX = Math.round((-transform.x + (viewW / 2)) / curScale - (w / 2));
      targetY = Math.round((-transform.y + (viewH / 2)) / curScale - (h / 2));
    }

    const newNode: DeskItem = {
      id: mindId,
      type: 'mind_map',
      title: 'Ý tưởng',
      x: targetX,
      y: targetY,
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 1,
      pageCount: 1,
      currentPageIndex: 0,
      pages: [],
      stickyText: normalizeNFC(text),
      mindMapParentId: parentId,
      mindMapColor: color,
      mindMapShape: 'pill',
      width: w,
      height: h
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, newNode] };
      })
    );
    setSelectedItemId(mindId);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'ADD_ITEM', payload: { item: newNode } });
    }
    return mindId;
  };

  const addSticker = (
    sticker: { type: 'emoji' | 'sticker' | 'gif'; name: string; content: string; url?: string; isSvg?: boolean; width?: number; height?: number },
    x?: number,
    y?: number,
    customWidth?: number,
    customHeight?: number
  ): string => {
    const stickerId = createUuid();
    const w = customWidth || sticker.width || (sticker.type === 'gif' ? 260 : sticker.type === 'sticker' ? 140 : 100);
    const h = customHeight || sticker.height || (sticker.type === 'gif' ? 200 : sticker.type === 'sticker' ? 140 : 100);

    let targetX = x;
    let targetY = y;
    if (targetX === undefined || targetY === undefined) {
      const viewW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const viewH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const curScale = transform.scale || 1;
      targetX = Math.round((-transform.x + (viewW / 2)) / curScale - (w / 2));
      targetY = Math.round((-transform.y + (viewH / 2)) / curScale - (h / 2));
    }

    const newSticker: DeskItem = {
      id: stickerId,
      type: 'sticker',
      title: sticker.name,
      x: targetX,
      y: targetY,
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 1,
      pageCount: 1,
      currentPageIndex: 0,
      pages: [],
      stickerData: sticker,
      width: w,
      height: h
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, newSticker] };
      })
    );
    setSelectedItemId(stickerId);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'ADD_ITEM', payload: { item: newSticker } });
    }
    return stickerId;
  };

  const addVoiceNote = (voiceData: import('@/types/studyspace').VoiceNoteData, x?: number, y?: number): string => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return '';
    const voiceId = createUuid();
    const w = 340;
    const h = 76;

    let targetX = x;
    let targetY = y;
    if (targetX === undefined || targetY === undefined) {
      const viewW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const viewH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const curScale = transform.scale || 1;
      const centerX = (-transform.x + (viewW / 2)) / curScale - (w / 2);
      const centerY = (-transform.y + (viewH / 2)) / curScale - (h / 2);
      const jitterX = Math.round(Math.random() * 40 - 20);
      const jitterY = Math.round(Math.random() * 40 - 20);
      targetX = Math.round(centerX + jitterX);
      targetY = Math.round(centerY + jitterY);
    }

    const newVoiceNote: DeskItem = {
      id: voiceId,
      type: 'voice_note',
      title: 'Note ghi âm',
      x: targetX,
      y: targetY,
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 1,
      pageCount: 1,
      currentPageIndex: 0,
      pages: [],
      voiceNoteData: voiceData,
      width: w,
      height: h,
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, newVoiceNote] };
      })
    );
    setSelectedItemId(voiceId);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'ADD_ITEM', payload: { item: newVoiceNote } });
    }
    return voiceId;
  };

  const updateVoiceNoteTranscript = (id: string, transcript: string) => {
    const normalized = normalizeNFC(transcript);
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id && item.voiceNoteData
              ? {
                  ...item,
                  voiceNoteData: {
                    ...item.voiceNoteData,
                    transcript: normalized,
                    isTranscribed: true
                  }
                }
              : item
          )
        };
      })
    );
  };

  const updateCodeBlock = (id: string, snippet: string, language?: string) => {
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id
              ? { ...item, codeSnippet: snippet, codeLanguage: language ?? item.codeLanguage }
              : item
          )
        };
      })
    );
  };

  const updateMindMapNode = (id: string, text: string, color?: string, shape?: 'pill' | 'rectangle' | 'cloud') => {
    const normalized = text.normalize('NFC');
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item =>
            item.id === id
              ? {
                  ...item,
                  stickyText: normalized,
                  mindMapColor: color ?? item.mindMapColor,
                  mindMapShape: shape ?? item.mindMapShape
                }
              : item
          )
        };
      })
    );
  };

  const addIntelineThread = (params: {
    sourceItemId: string;
    sourcePageNumber: number;
    selectedText: string;
    question: string;
    answer: string;
    sourceOffset?: { x: number; y: number };
  }): string => {
    const sourceItem = activeSpace.items.find(i => i.id === params.sourceItemId);
    const placeX = sourceItem ? sourceItem.x + (sourceItem.type === 'book' ? 750 : 390) : 500;
    const placeY = sourceItem ? sourceItem.y + 30 : 300;

    const stickyId = createUuid();
    const stickyText = `[INTELINE TRÍ TUỆ TỪNG DÒNG]\n"${params.selectedText.slice(0, 90)}..."\n\nTrả lời:\n${params.answer}`;

    const newSticky: DeskItem = {
      id: stickyId,
      type: 'sticky_note',
      title: 'Inteline Note',
      x: placeX,
      y: placeY,
      rotation: Math.floor(Math.random() * 6) - 3,
      scale: 1,
      zIndex: maxZIndex + 3,
      pageCount: 1,
      currentPageIndex: 0,
      stickyColor: '#fed7aa',
      stickyText,
      pages: []
    };

    const threadId = createUuid();
    const newThread: IntelineThread = {
      id: threadId,
      sourceItemId: params.sourceItemId,
      sourcePageNumber: params.sourcePageNumber,
      selectedText: params.selectedText,
      sourceOffset: params.sourceOffset || { x: 200, y: 150 },
      targetStickyId: stickyId,
      question: params.question,
      answer: params.answer,
      createdAt: new Date().toISOString()
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: [...s.items, newSticky],
          threads: [...(s.threads || []), newThread]
        };
      })
    );

    return stickyId;
  };

  const addBook = (
    title = 'Sổ tay bài học',
    x?: number,
    y?: number,
    coverColor = 'brown',
    initialPages?: { title?: string; text: string; image?: string }[]
  ): string => {
    const bookId = createUuid();
    const w = 980;
    const h = 640;

    let targetX = x;
    let targetY = y;
    if (targetX === undefined || targetY === undefined) {
      const viewW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const viewH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const curScale = transform.scale || 1;
      targetX = Math.round((-transform.x + (viewW / 2)) / curScale - (w / 2));
      targetY = Math.round((-transform.y + (viewH / 2)) / curScale - (h / 2));
    }

    const defaultPages = [
      {
        id: createUuid(),
        pageNumber: 1,
        title: 'Mục lục & Giới thiệu',
        text: `# ${title}\n\nChào mừng bạn đến với cuốn sổ tay học tập trên GreenLearn.\n\n### Hướng dẫn sử dụng:\n- Sử dụng các tab bookmark bên cạnh phải để lật nhanh giữa các trang.\n- Bấm công cụ STudy hoặc Inteline để trò chuyện hỏi đáp sâu với AI.\n- Ghi chú hoặc vẽ tự do trực tiếp lên mặt sách.`
      },
      {
        id: createUuid(),
        pageNumber: 2,
        title: 'Phần 1: Kiến thức trọng tâm',
        text: `### 1. Khái niệm cốt lõi\n\nGhi chú các định nghĩa, định lý và công thức then chốt tại đây.\n\n$$\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}$$\n\n### 2. Điểm cần lưu ý\n- Nắm vững bản chất trước khi giải bài tập mẫu.\n- Liên kết với các sơ đồ tư duy liên quan trên bàn học.`
      },
      {
        id: createUuid(),
        pageNumber: 3,
        title: 'Phần 2: Ví dụ minh họa & Ứng dụng',
        text: `### Ví dụ áp dụng thực tế:\n\nCho hàm mục tiêu tối ưu hóa:\n$$\\min_{x} f(x) \\quad \\text{với ràng buộc} \\quad g(x) \\le 0$$\n\nCác bước giải chi tiết:\n1. Xác định hàm mục tiêu và tập ràng buộc khả thi.\n2. Lập hàm Lagrange tương ứng.\n3. Giải hệ phương trình điều kiện KKT.`
      },
      {
        id: createUuid(),
        pageNumber: 4,
        title: 'Phần 3: Bài tập rèn luyện & Tổng kết',
        text: `### Câu hỏi tự kiểm tra:\n1. Nêu sự khác biệt giữa hai phương pháp tiếp cận chính.\n2. Phân tích độ phức tạp thuật toán và đánh giá hiệu năng.\n\n*Ghi chú ôn tập:* Hoàn thành bộ thẻ ghi nhớ flashcards và bài kiểm tra AI tương ứng.`
      }
    ];

    const pages: PageContent[] = initialPages !== undefined
      ? initialPages.map((p, idx) => ({
          id: createUuid(),
          pageNumber: idx + 1,
          title: normalizeNFC(p.title || `Trang ${idx + 1}`),
          text: normalizeNFC(p.text),
          image: p.image
        }))
      : defaultPages.map(p => ({
          ...p,
          title: normalizeNFC(p.title),
          text: normalizeNFC(p.text)
        }));

    const colorThemeMap: Record<string, string> = {
      brown: '#5c3920',
      burgundy: '#6b1d28',
      navy: '#1e3a5f',
      forest: '#1b4d3e',
      plum: '#5b2149'
    };

    const newBook: DeskItem = {
      id: bookId,
      type: 'book',
      title: normalizeNFC(title),
      x: targetX,
      y: targetY,
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 1,
      pageCount: pages.length,
      currentPageIndex: 0,
      pages,
      coverColor,
      colorTheme: colorThemeMap[coverColor] || '#5c3920',
      isBinder: false,
      width: w,
      height: h
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, newBook] };
      })
    );
    setMaxZIndex(prev => prev + 1);
    setSelectedItemId(bookId);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({
        type: 'ADD_ITEM',
        payload: { item: stripItemForRealtimeBroadcast(newBook) }
      });
      if (newBook.pages && newBook.pages.length > 0) {
        broadcastItemPagesChunks(newBook.id, newBook.pages);
        if (
          isMultiplayerHostRef.current &&
          multiplayerPeersRef.current.length > 0 &&
          userIdRef.current &&
          multiplayerRoomIdRef.current &&
          newBook.pages.some(p => p.image?.startsWith('data:'))
        ) {
          const initialPageNums = newBook.pages.slice(0, 4).map(p => p.pageNumber);
          void RoomBookImageService.ensureUploadedAndSignedUrls({
            userId: userIdRef.current,
            roomId: multiplayerRoomIdRef.current,
            itemId: newBook.id,
            pages: newBook.pages,
            pageNumbers: initialPageNums,
          }).then((urls) => {
            if (Object.keys(urls).length > 0) {
              broadcastDeskActionRef.current({
                type: 'PAGE_URLS',
                payload: { targetId: 'all', itemId: newBook.id, urls },
              });
            }
          });
        }
      }
    }
    return bookId;
  };

  const addUploadedDocument = (
    title: string,
    rawPages: { title?: string; text: string; image?: string }[],
    options?: {
      spreadsheetData?: import('@/types/studyspace').SpreadsheetData;
      presentationData?: import('@/types/studyspace').PresentationData;
    }
  ) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    const pageCount = rawPages.length;
    const type: import('@/types/studyspace').ItemType = options?.spreadsheetData
      ? 'spreadsheet'
      : options?.presentationData
      ? 'presentation'
      : pageCount <= 1
      ? 'paper'
      : 'book';

    const pages: PageContent[] = rawPages.map((p, idx) => ({
      id: createUuid(),
      pageNumber: idx + 1,
      title: normalizeNFC(p.title || `Trang ${idx + 1}`),
      text: normalizeNFC(p.text),
      image: p.image
    }));

    const newItem: DeskItem = {
      id: createUuid(),
      type,
      title: normalizeNFC(title),
      x: 320 + Math.random() * 80,
      y: 200 + Math.random() * 60,
      rotation: type === 'spreadsheet' || type === 'presentation' ? 0 : Math.floor(Math.random() * 6) - 3,
      scale: 1,
      zIndex: maxZIndex + 1,
      pageCount,
      currentPageIndex: 0,
      pages,
      width: type === 'spreadsheet' ? 580 : type === 'presentation' ? 620 : undefined,
      height: type === 'spreadsheet' ? 400 : type === 'presentation' ? 400 : undefined,
      spreadsheetData: options?.spreadsheetData,
      presentationData: options?.presentationData,
      colorTheme:
        type === 'spreadsheet'
          ? '#16A34A'
          : type === 'presentation'
          ? '#0D9488'
          : type === 'book'
          ? '#1e3a8a'
          : '#047857'
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, newItem] };
      })
    );
    setMaxZIndex(prev => prev + 1);
    setSelectedItemId(newItem.id);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({
        type: 'ADD_ITEM',
        payload: { item: stripItemForRealtimeBroadcast(newItem) }
      });
      if (newItem.pages && newItem.pages.length > 0) {
        broadcastItemPagesChunks(newItem.id, newItem.pages);
        if (
          isMultiplayerHostRef.current &&
          multiplayerPeersRef.current.length > 0 &&
          userIdRef.current &&
          multiplayerRoomIdRef.current &&
          newItem.pages.some(p => p.image?.startsWith('data:'))
        ) {
          const initialPageNums = newItem.pages.slice(0, 4).map(p => p.pageNumber);
          void RoomBookImageService.ensureUploadedAndSignedUrls({
            userId: userIdRef.current,
            roomId: multiplayerRoomIdRef.current,
            itemId: newItem.id,
            pages: newItem.pages,
            pageNumbers: initialPageNums,
          }).then((urls) => {
            if (Object.keys(urls).length > 0) {
              broadcastDeskActionRef.current({
                type: 'PAGE_URLS',
                payload: { targetId: 'all', itemId: newItem.id, urls },
              });
            }
          });
        }
      }
    }
  };

  const addSpreadsheet = (
    title = 'Bảng tính mới',
    sheets?: import('@/types/studyspace').SpreadsheetSheet[]
  ): string => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return '';
    const itemId = createUuid();
    const defaultSheets = sheets || [
      {
        name: 'Trang 1',
        rows: [
          ['STT', 'Nội dung công việc', 'Số lượng', 'Đơn giá', 'Ghi chú'],
          ['1', 'Tài liệu học tập', '2', '50.000', 'Đã chuẩn bị'],
          ['2', 'Giáo trình tham khảo', '1', '120.000', 'Thư viện'],
          ['3', 'Bộ bài tập ôn luyện', '3', '30.000', 'Đang làm'],
        ],
      },
    ];

    const newItem: DeskItem = {
      id: itemId,
      type: 'spreadsheet',
      title: normalizeNFC(title),
      x: 340 + Math.random() * 60,
      y: 200 + Math.random() * 50,
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 1,
      pageCount: defaultSheets.length,
      currentPageIndex: 0,
      width: 580,
      height: 400,
      pages: defaultSheets.map((s, idx) => ({
        id: createUuid(),
        pageNumber: idx + 1,
        title: s.name,
        text: s.rows.map(r => r.join(' | ')).join('\n'),
      })),
      spreadsheetData: {
        sheets: defaultSheets,
        activeSheetIndex: 0,
      },
      colorTheme: '#16A34A',
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, newItem] };
      })
    );
    setMaxZIndex(prev => prev + 1);
    setSelectedItemId(itemId);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({
        type: 'ADD_ITEM',
        payload: { item: stripItemForRealtimeBroadcast(newItem) }
      });
      if (newItem.pages && newItem.pages.length > 0) {
        broadcastItemPagesChunks(newItem.id, newItem.pages);
      }
    }
    return itemId;
  };

  const addPresentation = (
    title = 'Bài thuyết trình mới',
    slides?: import('@/types/studyspace').PresentationSlide[]
  ): string => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return '';
    const itemId = createUuid();
    const defaultSlides = slides || [
      {
        id: createUuid(),
        slideNumber: 1,
        title: 'Tiêu Đề Bài Thuyết Trình',
        body: 'Thuyết trình nhóm học tập GreenLearn\n\nNội dung chính và tóm tắt đề tài.',
        notes: 'Chào mừng các bạn đến với buổi thuyết trình!',
      },
      {
        id: createUuid(),
        slideNumber: 2,
        title: 'Mục Tiêu & Phương Pháp',
        body: '1. Khám phá kiến thức cốt lõi\n2. Phân tích số liệu và giải pháp\n3. Thảo luận và phản biện nhóm',
        notes: 'Nhấn mạnh 3 mục tiêu trọng tâm.',
      },
    ];

    const newItem: DeskItem = {
      id: itemId,
      type: 'presentation',
      title: normalizeNFC(title),
      x: 360 + Math.random() * 60,
      y: 210 + Math.random() * 50,
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 1,
      pageCount: defaultSlides.length,
      currentPageIndex: 0,
      width: 620,
      height: 400,
      pages: defaultSlides.map((s, idx) => ({
        id: isValidUuid(s.id) ? s.id : createUuid(),
        pageNumber: idx + 1,
        title: s.title,
        text: `## ${s.title}\n\n${s.body}`,
        notes: s.notes,
      })),
      presentationData: {
        slides: defaultSlides,
        currentSlideIndex: 0,
      },
      colorTheme: '#0D9488',
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, newItem] };
      })
    );
    setMaxZIndex(prev => prev + 1);
    setSelectedItemId(itemId);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({
        type: 'ADD_ITEM',
        payload: { item: stripItemForRealtimeBroadcast(newItem) }
      });
      if (newItem.pages && newItem.pages.length > 0) {
        broadcastItemPagesChunks(newItem.id, newItem.pages);
      }
    }
    return itemId;
  };

  const addExamSheet = (
    title: string, 
    questions: import('@/types/studyspace').ExamQuestion[], 
    timeLimitMinutes = 15,
    pos?: { x: number; y: number }
  ): string => {
    const sheetId = createUuid();
    const NOTE_COLORS = ['#fef08a', '#fed7aa', '#bbf7d0', '#bae6fd', '#fbcfe8'];
    const randomColor = NOTE_COLORS[Math.floor(Math.random() * NOTE_COLORS.length)];

    const examItem: DeskItem = {
      id: sheetId,
      type: 'paper',
      title: normalizeNFC(title),
      x: pos ? pos.x : (380 + Math.random() * 40),
      y: pos ? pos.y : (160 + Math.random() * 40),
      rotation: 0,
      scale: 1,
      zIndex: maxZIndex + 2,
      pageCount: 1,
      currentPageIndex: 0,
      isExamSheet: true,
      stickyColor: randomColor,
      width: 380,
      height: 490,
      examData: {
        timeLimitMinutes,
        remainingSeconds: timeLimitMinutes * 60,
        questions,
        userAnswers: {},
        isGraded: false,
        totalQuestions: questions.length
      },
      pages: [{
        id: createUuid(),
        pageNumber: 1,
        title: normalizeNFC(title),
        text: questions.map((q, idx) => `Câu ${idx + 1}: ${q.question}`).join('\n\n')
      }]
    };

    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: [...s.items, examItem] };
      })
    );
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'ADD_ITEM', payload: { item: examItem } });
    }

    return sheetId;
  };

  const updateExamAnswer = (itemId: string, questionId: string, answerIdx: number) => {
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item => {
            if (item.id !== itemId || !item.examData) return item;
            return {
              ...item,
              examData: {
                ...item.examData,
                userAnswers: {
                  ...item.examData.userAnswers,
                  [questionId]: answerIdx
                }
              }
            };
          })
        };
      })
    );
  };

  const gradeExam = (itemId: string) => {
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item => {
            if (item.id !== itemId || !item.examData) return item;
            const { questions, userAnswers } = item.examData;
            let correct = 0;
            questions.forEach(q => {
              if (userAnswers[q.id] === q.correctAnswer) {
                correct++;
              }
            });
            const score = Math.round((correct / (questions.length || 1)) * 100) / 10;
            let teacherNote = 'Cần cố gắng thêm ở các câu lý thuyết!';
            if (score >= 9) teacherNote = 'Xuất sắc! Nắm rất vững toàn bộ trọng tâm bài học.';
            else if (score >= 7) teacherNote = 'Khá tốt! Đã nắm được các khái niệm cốt lõi.';
            else if (score >= 5) teacherNote = 'Đạt yêu cầu cơ bản. Hãy xem lại các câu sai.';

            return {
              ...item,
              examData: {
                ...item.examData,
                isGraded: true,
                score,
                teacherNote
              }
            };
          })
        };
      })
    );
  };

  const resetExam = (itemId: string) => {
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return {
          ...s,
          items: s.items.map(item => {
            if (item.id !== itemId || !item.examData) return item;
            return {
              ...item,
              examData: {
                ...item.examData,
                isGraded: false,
                userAnswers: {},
                score: undefined,
                teacherNote: undefined
              }
            };
          })
        };
      })
    );
  };

  const removeDeskItem = (id: string) => {
    if (!isApplyingRemoteAction.current && isViewerSession()) return;
    if (status === 'authenticated' && !isMultiplayerGuestRef.current) {
      StudySpaceService.deleteItem(id).catch(() => {});
      if (isMultiplayerHost && multiplayerRoomId) {
        void RoomBookImageService.cleanupItemFiles(multiplayerRoomId, id);
      }
    }
    void deleteItemPageImagesFromIDB(id);
    const curId = activeSpaceIdRef.current;
    savedItemFingerprintsRef.current.get(curId)?.delete(id);
    savedPageFingerprintsRef.current.get(curId)?.delete(id);
    setSpaces(sList =>
      sList.map(s => {
        if (s.id !== activeSpaceId) return s;
        return { ...s, items: s.items.filter(item => item.id !== id) };
      })
    );
    setStrokes(prev => prev.filter(s => s.attachedToItemId !== id));
    if (selectedItemId === id) setSelectedItemId(null);
    if (!isApplyingRemoteAction.current) {
      broadcastDeskActionRef.current({ type: 'DELETE_ITEM', payload: { id } });
    }
  };

  const togglePanLock = () => {
    setIsPanLocked(prev => !prev);
  };

  return (
    <StudySpaceContext.Provider
      value={{
        spaces,
        activeSpaceId,
        activeSpace,
        transform,
        selectedItemId,
        searchQuery,
        isPanLocked,
        focusedItemId,
        isFocusNoticeVisible,
        enterFocusMode,
        exitFocusMode,
        triggerFocusNotice,
        switchSpace,
        createSpace,
        createSpaceFromTemplate,
        setTransform,
        panBy,
        zoomBy,
        rotateDeskBy,
        resetDeskRotation,
        resetView,
        selectItem,
        updateItemPosition,
        updateDeskItem,
        updateItemDimensions,
        updateItemRotation,
        updateItemTitle,
        setItemRotation,
        bringToFront,
        turnBookPage,
        setBookPage,
        combineIntoBinder,
        detachPageFromBinder,
        addPageToBook,
        updateStickyNoteText,
        updateStickyNoteColor,
        updateBookCoverColor,
        updateStickyNoteTextAlign,
        updateStickyNoteIsBold,
        tidyUpDesk,
        fitAllToScreen,
        addStickyNote,
        addBook,
        addCodeBlock,
        addMindMapNode,
        addSticker,
        addVoiceNote,
        updateVoiceNoteTranscript,
        updateCodeBlock,
        updateMindMapNode,
        addUploadedDocument,
        addSpreadsheet,
        addPresentation,
        addMarketItemToSpace,
        convertPaperToBook,
        addExamSheet,
        updateExamAnswer,
        gradeExam,
        resetExam,
        removeDeskItem,
        setSearchQuery,
        togglePanLock,
        activeTool,
        setActiveTool,
        penColor,
        setPenColor,
        penWidthLevel,
        setPenWidthLevel,
        stickyCreationColor,
        setStickyCreationColor,
        stickyCreationTemplate,
        setStickyCreationTemplate,
        strokes,
        currentStroke: activeStrokeStore.getStroke(),
        startStroke,
        appendPoint,
        finishStroke,
        cancelStroke,
        isFingerDrawingEnabled,
        setIsFingerDrawingEnabled,
        addStroke,
        undoStroke,
        redoStroke,
        redoStack,
        clearStrokes,
        removeStrokeById,
        removeStrokesInBox,
        updateThreadSourceOffset,
        threads: activeSpace.threads || [],
        addIntelineThread,
        isViewRotateMode,
        setIsViewRotateMode,
        // Multiplayer Realtime Synchronized State & Dispatchers
        multiplayerPeers,
        isMultiplayerConnected,
        multiplayerRoomId,
        isMultiplayerHost,
        multiplayerPermission,
        setMultiplayerPermission,
        startHostingRoom,
        joinMultiplayerRoom,
        leaveMultiplayerRoom,
        broadcastDeskAction,
        isFollowPresenter,
        setIsFollowPresenter,
        isViewerSession,
        isViewer,
        saveStatus,
        saveErrorMessage,
        saveCurrentSpaceImmediately,
        externalHighlightIds,
        // WebRTC Voice Chat State & Controls
        isMicOn: voiceChat.isMicOn,
        isMuted: voiceChat.isMuted,
        isDeafened: voiceChat.isDeafened,
        isSpeaking: voiceChat.isSpeaking,
        speakingPeers: voiceChat.speakingPeers,
        peerAudioVolumes: voiceChat.peerVolumes,
        setPeerAudioVolume: voiceChat.setPeerVolume,
        toggleMic: voiceChat.toggleMic,
        toggleMute: voiceChat.toggleMute,
        toggleDeafen: voiceChat.toggleDeafen,
        micError: voiceChat.micError,
        deleteSpaces,
        renameSpace
      }}
    >
      {children}
    </StudySpaceContext.Provider>
  );
}

export function useStudySpace() {
  const context = useContext(StudySpaceContext);
  if (!context) {
    throw new Error('useStudySpace must be used within a StudySpaceProvider');
  }
  return context;
}
