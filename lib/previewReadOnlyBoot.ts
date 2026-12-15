// Musí být PRVNÍ import v index.tsx: knihovny (Supabase) si fetch berou při svém načtení.
import { PREVIEW_READ_ONLY, installPreviewReadOnly } from './previewReadOnly';

if (PREVIEW_READ_ONLY && typeof window !== 'undefined') installPreviewReadOnly(window);
