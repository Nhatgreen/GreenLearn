export const VALID_ITEM_TYPES = [
  'paper',
  'book',
  'exam_sheet',
  'sticky_note',
  'roadmap',
  'code_block',
  'mind_map',
  'sticker',
  'spreadsheet',
  'presentation',
  'voice_note',
] as const;

export type McpItemType = (typeof VALID_ITEM_TYPES)[number];

export const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function negotiateProtocolVersion(requested: unknown): string {
  if (
    typeof requested === 'string' &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested;
  }
  return '2025-03-26';
}

export function clampInt(
  raw: unknown,
  defaultVal: number,
  min: number,
  max: number,
  fieldName = 'value'
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: defaultVal };
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    return { ok: false, error: `Tham số ${fieldName} phải là số nguyên hợp lệ.` };
  }
  if (raw < min || raw > max) {
    return {
      ok: false,
      error: `Tham số ${fieldName} phải nằm trong khoảng ${min}–${max}.`,
    };
  }
  return { ok: true, value: raw };
}

export function validateItemTypes(
  raw: unknown
): { ok: true; types?: McpItemType[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, types: undefined };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Tham số item_types phải là mảng chuỗi.' };
  }
  const result: McpItemType[] = [];
  for (const entry of raw) {
    if (
      typeof entry !== 'string' ||
      !(VALID_ITEM_TYPES as readonly string[]).includes(entry)
    ) {
      return {
        ok: false,
        error: `Loại vật thể không hợp lệ: ${String(entry)}.`,
      };
    }
    if (!result.includes(entry as McpItemType)) {
      result.push(entry as McpItemType);
    }
  }
  return { ok: true, types: result.length > 0 ? result : undefined };
}

export function truncateText(
  text: string,
  maxChars: number
): { text: string; truncated: boolean } {
  if (maxChars <= 0) {
    return { text: '', truncated: text.length > 0 };
  }
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  const suffix = '... [đã cắt bớt]';
  const sliceLen = Math.max(0, maxChars - suffix.length);
  return {
    text: text.slice(0, sliceLen) + (maxChars >= suffix.length ? suffix : ''),
    truncated: true,
  };
}

export interface DeskDocumentRowLike {
  id: string;
  space_id: string;
  title: string;
  item_type: string;
  x: number;
  y: number;
  rotation: number;
  scale: number;
  z_index: number;
  page_count: number;
  current_page_index: number;
  is_binder?: boolean | null;
  color_theme?: string | null;
  cover_color?: string | null;
  sticky_text?: string | null;
  sticky_color?: string | null;
  text_align?: string | null;
  is_bold?: boolean | null;
  is_exam_sheet?: boolean | null;
  exam_data?: unknown;
  source_documents?: unknown;
  width?: number | null;
  height?: number | null;
}

export interface DocumentPageRowLike {
  id?: string;
  document_id?: string;
  page_number: number;
  title?: string | null;
  content: string;
}

/**
 * Ánh xạ một hàng trong `desk_documents` (+ `document_pages`) sang đối tượng JSON trả về cho MCP.
 * Đồng bộ ánh xạ cột với `rowToDeskItem` trong `src/services/StudySpaceService.ts` (L55-L89).
 */
export function mapRowToMcpDeskItem(
  row: DeskDocumentRowLike,
  pages: DocumentPageRowLike[] = [],
  options: { includeText?: boolean; maxCharsPerItem?: number } = {}
): Record<string, unknown> {
  const includeText = options.includeText ?? true;
  const maxChars = options.maxCharsPerItem ?? 1500;
  let itemTruncated = false;

  const base: Record<string, unknown> = {
    id: row.id,
    type: row.item_type,
    title: row.title,
    x: row.x,
    y: row.y,
    rotation: row.rotation,
    scale: row.scale,
    zIndex: row.z_index,
    width: row.width ?? null,
    height: row.height ?? null,
    pageCount: row.page_count,
    currentPageIndex: row.current_page_index,
  };

  if (row.item_type === 'sticky_note') {
    if (row.sticky_text) {
      const cut = truncateText(row.sticky_text, maxChars);
      base.stickyText = cut.text;
      if (cut.truncated) itemTruncated = true;
    }
    if (row.sticky_color) base.stickyColor = row.sticky_color;
    if (row.text_align) base.textAlign = row.text_align;
    if (row.is_bold !== undefined && row.is_bold !== null) base.isBold = row.is_bold;
  } else if (row.item_type === 'code_block') {
    base.codeLanguage = row.color_theme || 'javascript';
    if (row.sticky_text) {
      const cut = truncateText(row.sticky_text, maxChars);
      base.codeSnippet = cut.text;
      if (cut.truncated) itemTruncated = true;
    }
  } else if (row.item_type === 'mind_map') {
    if (row.sticky_color) base.mindMapColor = row.sticky_color;
    const src = row.source_documents as Record<string, unknown> | null | undefined;
    if (src && typeof src === 'object' && typeof src.parentId === 'string') {
      base.mindMapParentId = src.parentId;
    }
  } else if (row.item_type === 'sticker' && row.exam_data) {
    base.stickerData = row.exam_data;
  } else if (row.item_type === 'spreadsheet' && row.exam_data) {
    base.spreadsheetData = row.exam_data;
  } else if (row.item_type === 'presentation' && row.exam_data) {
    base.presentationData = row.exam_data;
  } else if (row.item_type === 'voice_note' && row.exam_data) {
    const vn = row.exam_data as Record<string, unknown>;
    const sanitizedVoice: Record<string, unknown> = { ...vn };
    // Không trả audioBlob base64 quá lớn qua MCP văn bản
    if (typeof sanitizedVoice.audioBlob === 'string') {
      delete sanitizedVoice.audioBlob;
      sanitizedVoice.hasAudioBlob = true;
    }
    if (typeof sanitizedVoice.transcript === 'string') {
      const cut = truncateText(sanitizedVoice.transcript, maxChars);
      sanitizedVoice.transcript = cut.text;
      if (cut.truncated) itemTruncated = true;
    }
    base.voiceNoteData = sanitizedVoice;
  } else if (row.item_type === 'exam_sheet') {
    base.isExamSheet = row.is_exam_sheet ?? true;
    if (row.exam_data) {
      base.examData = row.exam_data;
    }
  } else {
    // book, paper, roadmap
    if (row.cover_color) base.coverColor = row.cover_color;
    if (row.color_theme) base.colorTheme = row.color_theme;
    if (row.is_binder) base.isBinder = row.is_binder;
    if (row.source_documents) base.sourceDocuments = row.source_documents;
  }

  if (includeText && pages.length > 0) {
    let remainingChars = maxChars;
    const mappedPages: Array<Record<string, unknown>> = [];

    for (const p of pages) {
      if (remainingChars <= 0) {
        itemTruncated = true;
        break;
      }
      const cut = truncateText(p.content || '', remainingChars);
      remainingChars -= cut.text.length;
      if (cut.truncated) itemTruncated = true;

      mappedPages.push({
        pageNumber: p.page_number,
        title: p.title ?? undefined,
        content: cut.text,
      });
    }
    base.pages = mappedPages;
  }

  if (itemTruncated) {
    base.truncated = true;
  }

  return base;
}

export function enforceDeskPayloadBudget<T>(
  items: T[],
  maxItems = 300,
  maxBytes = 150 * 1024
): { items: T[]; truncated: boolean } {
  const encoder = new TextEncoder();
  const result: T[] = [];
  let truncated = false;
  let totalBytes = 2; // '[]'

  for (let i = 0; i < items.length; i++) {
    if (result.length >= maxItems) {
      truncated = true;
      break;
    }
    const serialized = JSON.stringify(items[i]);
    const itemBytes = encoder.encode(serialized).length + (result.length > 0 ? 1 : 0);
    if (totalBytes + itemBytes > maxBytes) {
      truncated = true;
      break;
    }
    result.push(items[i]);
    totalBytes += itemBytes;
  }

  return { items: result, truncated };
}

export interface CreateItemPageInput {
  page_number: number;
  title: string | null;
  content: string;
}

export interface CreateItemInsertPayload {
  row: Omit<DeskDocumentRowLike, 'id'>;
  pages: CreateItemPageInput[];
}

export function computeNextDeskPosition(
  existing: Array<{ x?: number | null; y?: number | null; z_index?: number | null }>
): { nextX: number; nextY: number; nextZIndex: number } {
  let maxZ = 0;
  for (const item of existing) {
    if (typeof item.z_index === 'number' && Number.isFinite(item.z_index)) {
      if (item.z_index > maxZ) maxZ = item.z_index;
    }
  }
  const idx = existing.length;
  const col = idx % 4;
  const row = Math.floor(idx / 4);
  return {
    nextX: 120 + col * 320,
    nextY: 120 + row * 260,
    nextZIndex: maxZ + 1,
  };
}

function clampFloat(
  raw: unknown,
  defaultVal: number,
  min: number,
  max: number,
  fieldName: string
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: defaultVal };
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { ok: false, error: `Tham số ${fieldName} phải là số hợp lệ.` };
  }
  if (raw < min || raw > max) {
    return {
      ok: false,
      error: `Tham số ${fieldName} phải nằm trong khoảng ${min}–${max}.`,
    };
  }
  return { ok: true, value: raw };
}

export function validateCreateItemInput(
  args: Record<string, unknown>,
  defaults: { nextX?: number; nextY?: number; nextZIndex?: number } = {}
): { ok: true; spaceId: string; payload: CreateItemInsertPayload } | { ok: false; error: string } {
  const spaceId = args.space_id;
  if (!isValidUuid(spaceId)) {
    return { ok: false, error: 'Tham số space_id không phải UUID hợp lệ.' };
  }

  const itemType = args.item_type;
  if (
    typeof itemType !== 'string' ||
    !(VALID_ITEM_TYPES as readonly string[]).includes(itemType)
  ) {
    return {
      ok: false,
      error: `Loại vật thể item_type không hợp lệ: ${String(itemType)}.`,
    };
  }

  if (typeof args.title !== 'string' || args.title.trim().length === 0) {
    return { ok: false, error: 'Tham số title là bắt buộc và không được để trống.' };
  }
  const title = args.title.trim().slice(0, 200);

  const xCheck = clampFloat(args.x, defaults.nextX ?? 120, -50000, 50000, 'x');
  if (!xCheck.ok) return xCheck;
  const yCheck = clampFloat(args.y, defaults.nextY ?? 120, -50000, 50000, 'y');
  if (!yCheck.ok) return yCheck;
  const rotCheck = clampFloat(args.rotation, 0, -180, 180, 'rotation');
  if (!rotCheck.ok) return rotCheck;
  const scaleCheck = clampFloat(args.scale, 1, 0.2, 3, 'scale');
  if (!scaleCheck.ok) return scaleCheck;

  let width: number | null = null;
  if (args.width !== undefined && args.width !== null) {
    const wCheck = clampFloat(args.width, 260, 80, 3000, 'width');
    if (!wCheck.ok) return wCheck;
    width = wCheck.value;
  }

  let height: number | null = null;
  if (args.height !== undefined && args.height !== null) {
    const hCheck = clampFloat(args.height, 260, 80, 3000, 'height');
    if (!hCheck.ok) return hCheck;
    height = hCheck.value;
  }

  const zIndex = defaults.nextZIndex && defaults.nextZIndex >= 1 ? defaults.nextZIndex : 1;
  const contentStr = typeof args.content === 'string' ? args.content.slice(0, 50000) : undefined;

  const row: Omit<DeskDocumentRowLike, 'id'> = {
    space_id: spaceId.trim(),
    title,
    item_type: itemType,
    x: xCheck.value,
    y: yCheck.value,
    rotation: rotCheck.value,
    scale: scaleCheck.value,
    z_index: zIndex,
    page_count: 1,
    current_page_index: 0,
    is_binder: false,
    color_theme: typeof args.color_theme === 'string' ? args.color_theme.slice(0, 64) : null,
    cover_color: typeof args.cover_color === 'string' ? args.cover_color.slice(0, 64) : null,
    sticky_text: null,
    sticky_color: null,
    text_align: null,
    is_bold: false,
    is_exam_sheet: itemType === 'exam_sheet',
    exam_data: null,
    source_documents: null,
    width,
    height,
  };

  const pages: CreateItemPageInput[] = [];

  if (itemType === 'sticky_note') {
    const stickyText =
      typeof args.sticky_text === 'string'
        ? args.sticky_text.slice(0, 50000)
        : contentStr ?? '';
    row.sticky_text = stickyText;
    row.sticky_color =
      typeof args.sticky_color === 'string' ? args.sticky_color.slice(0, 64) : '#FEF08A';
    if (
      args.text_align === 'left' ||
      args.text_align === 'center' ||
      args.text_align === 'right'
    ) {
      row.text_align = args.text_align;
    }
    row.is_bold = Boolean(args.is_bold);
  } else if (itemType === 'code_block') {
    const snippet =
      typeof args.code_snippet === 'string'
        ? args.code_snippet.slice(0, 50000)
        : contentStr ?? '';
    row.sticky_text = snippet;
    row.color_theme =
      typeof args.code_language === 'string' && args.code_language.trim()
        ? args.code_language.trim().slice(0, 40)
        : row.color_theme || 'javascript';
  } else if (itemType === 'mind_map') {
    row.sticky_color =
      typeof args.mind_map_color === 'string'
        ? args.mind_map_color.slice(0, 64)
        : typeof args.sticky_color === 'string'
        ? args.sticky_color.slice(0, 64)
        : '#16A34A';
    if (args.mind_map_parent_id !== undefined && args.mind_map_parent_id !== null) {
      if (!isValidUuid(args.mind_map_parent_id)) {
        return { ok: false, error: 'Tham số mind_map_parent_id không phải UUID hợp lệ.' };
      }
      row.source_documents = { parentId: args.mind_map_parent_id.trim() };
    }
  } else if (itemType === 'exam_sheet') {
    const rawExam = args.exam_data;
    if (!rawExam || typeof rawExam !== 'object' || Array.isArray(rawExam)) {
      return { ok: false, error: 'Vật thể exam_sheet yêu cầu tham số exam_data hợp lệ.' };
    }
    const examObj = rawExam as Record<string, unknown>;
    if (!Array.isArray(examObj.questions) || examObj.questions.length === 0) {
      return { ok: false, error: 'exam_data.questions phải là mảng có ít nhất 1 câu hỏi.' };
    }
    if (examObj.questions.length > 100) {
      return { ok: false, error: 'exam_data.questions tối đa 100 câu hỏi.' };
    }
    const normalizedQuestions = examObj.questions.map((q, idx) => {
      const qObj = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>;
      const options = Array.isArray(qObj.options)
        ? qObj.options.map((opt) => String(opt))
        : [];
      const correctAnswer =
        typeof qObj.correctAnswer === 'number' && Number.isInteger(qObj.correctAnswer)
          ? qObj.correctAnswer
          : 0;
      return {
        id: typeof qObj.id === 'string' && qObj.id ? qObj.id : `q-${idx + 1}`,
        question: typeof qObj.question === 'string' ? qObj.question : '',
        options,
        correctAnswer,
        explanation: typeof qObj.explanation === 'string' ? qObj.explanation : undefined,
        type:
          qObj.type === 'mcq' || qObj.type === 'true_false' || qObj.type === 'short_answer'
            ? qObj.type
            : 'mcq',
      };
    });
    row.exam_data = {
      timeLimitMinutes:
        typeof examObj.timeLimitMinutes === 'number' && examObj.timeLimitMinutes > 0
          ? Math.min(300, Math.round(examObj.timeLimitMinutes))
          : 15,
      questions: normalizedQuestions,
      userAnswers: {},
      totalQuestions: normalizedQuestions.length,
      teacherNote: typeof examObj.teacherNote === 'string' ? examObj.teacherNote : undefined,
    };
  } else if (itemType === 'spreadsheet') {
    const rawSheet = args.spreadsheet_data;
    if (!rawSheet || typeof rawSheet !== 'object' || Array.isArray(rawSheet)) {
      return { ok: false, error: 'Vật thể spreadsheet yêu cầu tham số spreadsheet_data hợp lệ.' };
    }
    row.exam_data = rawSheet;
  } else if (itemType === 'presentation') {
    const rawPres = args.presentation_data;
    if (!rawPres || typeof rawPres !== 'object' || Array.isArray(rawPres)) {
      return { ok: false, error: 'Vật thể presentation yêu cầu tham số presentation_data hợp lệ.' };
    }
    const presObj = rawPres as Record<string, unknown>;
    if (!Array.isArray(presObj.slides) || presObj.slides.length === 0) {
      return { ok: false, error: 'presentation_data.slides phải có ít nhất 1 slide.' };
    }
    const normalizedSlides = presObj.slides.slice(0, 50).map((s, idx) => {
      const sObj = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
      return {
        id: typeof sObj.id === 'string' && sObj.id ? sObj.id : `slide-${idx + 1}`,
        slideNumber:
          typeof sObj.slideNumber === 'number' && Number.isInteger(sObj.slideNumber)
            ? sObj.slideNumber
            : idx + 1,
        title: typeof sObj.title === 'string' ? sObj.title : `Slide ${idx + 1}`,
        body: typeof sObj.body === 'string' ? sObj.body : '',
        notes: typeof sObj.notes === 'string' ? sObj.notes : undefined,
        image: typeof sObj.image === 'string' ? sObj.image : undefined,
      };
    });
    row.exam_data = {
      slides: normalizedSlides,
      currentSlideIndex: 0,
    };
    row.page_count = normalizedSlides.length;
  } else if (itemType === 'sticker') {
    const rawSticker = args.sticker_data;
    if (!rawSticker || typeof rawSticker !== 'object' || Array.isArray(rawSticker)) {
      return { ok: false, error: 'Vật thể sticker yêu cầu tham số sticker_data hợp lệ.' };
    }
    row.exam_data = rawSticker;
  } else if (itemType === 'voice_note') {
    const rawVoice = args.voice_note_data;
    if (!rawVoice || typeof rawVoice !== 'object' || Array.isArray(rawVoice)) {
      return { ok: false, error: 'Vật thể voice_note yêu cầu tham số voice_note_data hợp lệ.' };
    }
    row.exam_data = rawVoice;
  } else {
    // paper, book, roadmap
    if (Array.isArray(args.pages) && args.pages.length > 0) {
      if (args.pages.length > 50) {
        return { ok: false, error: 'Số trang tối đa khi tạo qua MCP là 50 trang.' };
      }
      args.pages.forEach((p, idx) => {
        const pObj = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
        pages.push({
          page_number: idx + 1,
          title: typeof pObj.title === 'string' ? pObj.title.slice(0, 200) : null,
          content: typeof pObj.content === 'string' ? pObj.content.slice(0, 50000) : '',
        });
      });
    } else {
      pages.push({
        page_number: 1,
        title,
        content: contentStr ?? '',
      });
    }
    row.page_count = pages.length;
  }

  return {
    ok: true,
    spaceId: spaceId.trim(),
    payload: { row, pages },
  };
}
