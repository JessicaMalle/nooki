import {
  Archive,
  File,
  FileCode2,
  FileImage,
  FileText,
  Folder,
  Link2,
  Settings2,
  TerminalSquare,
} from 'lucide-react';
import { classifyEntry } from '@/components/ssh/sshFormat';
import type { RemoteDirEntry } from '@/types';

interface SshEntryIconProps {
  entry: RemoteDirEntry;
  className?: string;
}

export function SshEntryIcon({ entry, className = 'w-4 h-4 shrink-0' }: SshEntryIconProps) {
  const cat = classifyEntry(entry);
  switch (cat) {
    case 'dir':
      return <Folder className={`${className} text-[var(--accent)]`} aria-hidden="true" />;
    case 'symlink':
      return <Link2 className={`${className} text-[var(--status-info)]`} aria-hidden="true" />;
    case 'markdown':
      return <FileText className={`${className} text-[var(--accent)]`} aria-hidden="true" />;
    case 'image':
      return <FileImage className={`${className} text-[#ec4899]`} aria-hidden="true" />;
    case 'code':
      return <FileCode2 className={`${className} text-[#3b82f6]`} aria-hidden="true" />;
    case 'config':
      return <Settings2 className={`${className} text-[#f59e0b]`} aria-hidden="true" />;
    case 'script':
      return <TerminalSquare className={`${className} text-[#10b981]`} aria-hidden="true" />;
    case 'archive':
      return <Archive className={`${className} text-[#f97316]`} aria-hidden="true" />;
    default:
      return <File className={`${className} text-[var(--text-muted)]`} aria-hidden="true" />;
  }
}
