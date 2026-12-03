import { useRef } from 'react';
import { Camera } from 'lucide-react';
import { GeneratedAvatar } from '@/components/GeneratedAvatar';

interface AvatarPickerProps {
  avatarPreview: string | null;
  displayName: string;
  fallbackName?: string | null;
  onSelectAvatar: (file: File) => void;
  onError: (error: string) => void;
}

/** Avatar preview circle with camera upload overlay and local image picking. */
export function AvatarPicker({
  avatarPreview,
  displayName,
  fallbackName,
  onSelectAvatar,
  onError,
}: AvatarPickerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handlePickAvatar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      onError('Avatar must be a JPG, PNG, or WebP image');
      return;
    }
    onSelectAvatar(file);
  };

  return (
    <div className="mb-6 flex flex-col items-center">
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="group relative h-24 w-24 overflow-hidden rounded-full bg-surface-elevated"
      >
        {avatarPreview ? (
          <img src={avatarPreview} alt="Avatar" className="h-full w-full object-cover" />
        ) : (
          <GeneratedAvatar
            name={displayName || fallbackName || 'Pulse member'}
            className="h-full w-full text-2xl"
          />
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-active:opacity-100">
          <Camera className="h-6 w-6 text-white" />
        </span>
      </button>
      <p className="mt-2 text-xs text-white/40">Tap to change photo (JPG/PNG, auto-compressed)</p>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handlePickAvatar}
      />
    </div>
  );
}
