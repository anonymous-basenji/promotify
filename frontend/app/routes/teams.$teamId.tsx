import { useState, useMemo, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router';
import {
  Share2,
  Copy,
  Check,
  Plus,
  Search,
  Edit3,
  Trash2,
  ExternalLink,
  Calendar,
  AlertCircle,
  Sparkles,
  X,
  Undo,
  History,
  Loader2,
  Save,
  Layers,
  RotateCcw,
  FileText,
  Users,
  Download,
  Image as ImageIcon,
  Star,
} from 'lucide-react';
import { useAuth } from '~/context/AuthContext';
import { apiFetch } from '~/lib/api';
import { recordTeamAccess } from '~/lib/teamAccess';
import { supabase } from '~/lib/supabaseClient';
import type { DayOfWeek, FacebookGroup, PostLog, Team, ViewFilter, TeamSnippet, TeamImage } from '~/types/promotify';
import { DAYS_OF_WEEK } from '~/types/promotify';
import { HeaderBar } from '~/components/HeaderBar';
import { TeamMembersModal } from '~/components/TeamMembersModal';
import { PostHistoryDrawer } from '~/components/PostHistoryDrawer';
import './teams.$teamId.css';

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES = 20; // Enforced by the database
const IMAGE_DISCLAIMER =
  "Images aren't private. Anyone with an image's link can view it, and photos may include location data. Don't upload anything confidential.";

// Browsers only reliably accept PNG on the clipboard
async function fetchAsPng(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Failed to load image');
  const bitmap = await createImageBitmap(await response.blob());
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Failed to convert image'))), 'image/png');
  });
}

// A group is restricted if it can't be posted every day or has posting rules in its notes
function isRestricted(group: FacebookGroup) {
  return group.allowed_days.length < 7 || Boolean(group.notes && group.notes.trim());
}

export default function TeamDashboard() {
  const { teamId } = useParams<{ teamId: string }>();
  const { user, isLoading: isAuthLoading } = useAuth();
  const navigate = useNavigate();

  const [team, setTeam] = useState<Team | null>(null);
  const isAdmin = team?.user_role === 'owner' || team?.user_role === 'admin';
  const [groups, setGroups] = useState<FacebookGroup[]>([]);
  const [todayPosts, setTodayPosts] = useState<Record<string, PostLog[]>>({});
  // created_at of each group's latest post log (all time); groups never posted in are absent
  const [lastPostedAt, setLastPostedAt] = useState<Record<string, string>>({});
  // Group ids posted on each date this week (Mon-Sun), keyed by YYYY-MM-DD; null if loading it failed
  const [weekPosted, setWeekPosted] = useState<Record<string, string[]> | null>({});
  const [postCounts, setPostCounts] = useState<Record<string, number>>({});
  const [promoText, setPromoText] = useState('');
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [snippets, setSnippets] = useState<TeamSnippet[]>([]);
  const [snippetsFailed, setSnippetsFailed] = useState(false);
  const [selectedSnippetId, setSelectedSnippetId] = useState<string | null>(null);
  const [isSnippetModalOpen, setIsSnippetModalOpen] = useState(false);
  const [editingSnippet, setEditingSnippet] = useState<TeamSnippet | null>(null);
  const [snippetTitle, setSnippetTitle] = useState('');
  const [snippetContent, setSnippetContent] = useState('');
  const [isSavingSnippet, setIsSavingSnippet] = useState(false);

  const activeSnippet = useMemo(() => {
    if (!snippets || snippets.length === 0) return null;
    return snippets.find((s) => s.team_snippet_id === selectedSnippetId) || snippets[0];
  }, [snippets, selectedSnippetId]);

  const [images, setImages] = useState<TeamImage[]>([]);
  const [imagesFailed, setImagesFailed] = useState(false);
  const [isImageModalOpen, setIsImageModalOpen] = useState(false);
  const [imageTitle, setImageTitle] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [pendingImage, setPendingImage] = useState<TeamImage | null>(null); // Saved, but its file isn't uploaded yet
  const [imageError, setImageError] = useState<string | null>(null);
  const [isSavingImage, setIsSavingImage] = useState(false);
  const [busyImageId, setBusyImageId] = useState<string | null>(null);

  const isImageLimitReached = images.length >= MAX_IMAGES;
  const mainImage = images.find((i) => i.team_image_id === team?.promo_image_id) ?? null;

  useEffect(() => {
    if (!imageFile) {
      setImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  useEffect(() => {
    if (user && teamId) recordTeamAccess(user.id, teamId);
  }, [user, teamId]);

  const [isEditingPromo, setIsEditingPromo] = useState(false);
  const [tempPromoText, setTempPromoText] = useState('');
  const [isSavingPromo, setIsSavingPromo] = useState(false);

  const [selectedFilter, setSelectedFilter] = useState<ViewFilter>('today');
  const [showRestrictedOnly, setShowRestrictedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'members' | 'restricted' | 'posted' | 'recent' | 'leastRecent'>('recent');
  const [searchQuery, setSearchQuery] = useState('');

  const [isMembersModalOpen, setIsMembersModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [editTeamName, setEditTeamName] = useState('');
  const [editTeamDesc, setEditTeamDesc] = useState('');
  const [isSavingTeam, setIsSavingTeam] = useState(false);
  const [isResettingPosts, setIsResettingPosts] = useState(false);
  const [historyDrawerGroup, setHistoryDrawerGroup] = useState<FacebookGroup | null>(null);

  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<FacebookGroup | null>(null);
  const [formName, setFormName] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formMemberCount, setFormMemberCount] = useState<string>('');
  const [formDays, setFormDays] = useState<Record<DayOfWeek, boolean>>({
    Sunday: true,
    Monday: true,
    Tuesday: true,
    Wednesday: true,
    Thursday: true,
    Friday: true,
    Saturday: true,
  });
  const [isSavingGroup, setIsSavingGroup] = useState(false);
  const [postingGroupIds, setPostingGroupIds] = useState<Record<string, boolean>>({});
  const [unmarkingGroupIds, setUnmarkingGroupIds] = useState<Record<string, boolean>>({});
  const [resettingGroupIds, setResettingGroupIds] = useState<Record<string, boolean>>({});
  const [deletingGroupIds, setDeletingGroupIds] = useState<Record<string, boolean>>({});
  const [deletingSnippetId, setDeletingSnippetId] = useState<string | null>(null);

  // Local date as YYYY-MM-DD (en-CA formats that way); toISOString would give the UTC date
  const todayStr = useMemo(() => new Date().toLocaleDateString('en-CA'), []);
  const todayDayName = useMemo<DayOfWeek>(() => {
    const dayIndex = new Date().getDay();
    return DAYS_OF_WEEK[dayIndex];
  }, []);
  // This week's dates, Monday through Sunday, in local time
  const weekDates = useMemo(() => {
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      return { dateStr: d.toLocaleDateString('en-CA'), dayName: DAYS_OF_WEEK[d.getDay()] };
    });
  }, []);

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 2500);
  };

  useEffect(() => {
    if (!isAuthLoading && !user) {
      navigate('/login', { replace: true });
    }
  }, [user, isAuthLoading, navigate]);

  const loadDashboardData = useCallback(async () => {
    if (!teamId || !user) return;
    setIsLoadingDashboard(true);
    setErrorMsg(null);

    try {
      const teamData = await apiFetch<Team>(`/api/teams/${teamId}`);
      if (!teamData) {
        setErrorMsg('Team workspace not found or you do not have permission to view it.');
        setIsLoadingDashboard(false);
        return;
      }
      setTeam(teamData);
      setEditTeamName(teamData.name);
      setEditTeamDesc(teamData.description || '');
      setPromoText(teamData.promo_text || '');
      setTempPromoText(teamData.promo_text || '');

      const [groupData, todayLogs, counts, snippetData, imageData, weekData, lastPosted] = await Promise.all([
        apiFetch<FacebookGroup[]>(`/api/teams/${teamId}/groups`),
        apiFetch<Record<string, PostLog[]>>(
          `/api/teams/${teamId}/posts/today?date=${encodeURIComponent(todayStr)}`
        ),
        apiFetch<Record<string, number>>(`/api/teams/${teamId}/posts/counts`),
        apiFetch<TeamSnippet[]>(`/api/teams/${teamId}/snippets`).catch((err) => {
          console.error('Failed to load saved texts:', err);
          return null;
        }),
        apiFetch<TeamImage[]>(`/api/teams/${teamId}/images`).catch((err) => {
          console.error('Failed to load images:', err);
          return null;
        }),
        // Earlier days of this week, one request each (today is todayLogs; future days have no posts)
        Promise.all(
          weekDates
            .filter((d) => d.dateStr < todayStr)
            .map(async ({ dateStr }) => {
              const logs = await apiFetch<Record<string, PostLog[]>>(
                `/api/teams/${teamId}/posts/today?date=${encodeURIComponent(dateStr)}`
              );
              return [dateStr, Object.keys(logs).filter((id) => logs[id].length > 0)] as const;
            })
        )
          .then((entries): Record<string, string[]> => Object.fromEntries(entries))
          .catch((err) => {
            console.error('Failed to load weekly progress:', err);
            return null;
          }),
        apiFetch<Record<string, string>>(`/api/teams/${teamId}/posts/last-posted`).catch((err) => {
          console.error('Failed to load last posted times:', err);
          return {};
        }),
      ]);

      setGroups(groupData);
      setTodayPosts(todayLogs);
      setPostCounts(counts);
      setLastPostedAt(lastPosted);
      setSnippets(snippetData || []);
      setSnippetsFailed(snippetData === null);
      setImages(imageData || []);
      setImagesFailed(imageData === null);
      setWeekPosted(weekData);
    } catch (err: unknown) {
      setErrorMsg((err as Error).message || 'Failed to load team data');
    } finally {
      setIsLoadingDashboard(false);
    }
  }, [teamId, user, todayStr, weekDates]);

  useEffect(() => {
    if (user && teamId) {
      loadDashboardData();
    }
  }, [user, teamId, loadDashboardData]);

  const handleCopyPromoText = async () => {
    if (!promoText || !promoText.trim()) {
      triggerToast('No promo text set yet! Click "Edit Copy" to add one. ✏️');
      return;
    }

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(promoText);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = promoText;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      triggerToast('Promo text copied to clipboard! 📋');
    } catch (err) {
      console.error('Failed to copy to clipboard:', err);
      triggerToast('Could not copy text to clipboard.');
    }
  };

  const handleSavePromoText = async () => {
    if (!teamId) return;
    setIsSavingPromo(true);
    try {
      await apiFetch<{ success: boolean }>(`/api/teams/${teamId}/promo`, {
        method: 'PATCH',
        body: JSON.stringify({ promoText: tempPromoText }),
      });
      setPromoText(tempPromoText);
      setIsEditingPromo(false);
      triggerToast('Promo text updated! 💾');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setIsSavingPromo(false);
    }
  };

  const handleOpenAddSnippet = () => {
    setEditingSnippet(null);
    setSnippetTitle('');
    setSnippetContent('');
    setIsSnippetModalOpen(true);
  };

  const handleOpenEditSnippet = (snippet: TeamSnippet) => {
    setEditingSnippet(snippet);
    setSnippetTitle(snippet.title);
    setSnippetContent(snippet.content);
    setIsSnippetModalOpen(true);
  };

  const handleSaveSnippet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamId || !snippetTitle.trim() || !snippetContent.trim()) return;

    setIsSavingSnippet(true);
    setErrorMsg(null);
    try {
      if (editingSnippet) {
        const updated = await apiFetch<TeamSnippet>(
          `/api/teams/${teamId}/snippets/${editingSnippet.team_snippet_id}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              title: snippetTitle.trim(),
              content: snippetContent.trim(),
            }),
          }
        );
        setSnippets((prev) =>
          prev.map((s) => (s.team_snippet_id === updated.team_snippet_id ? updated : s))
        );
        triggerToast('Snippet updated! ✨');
      } else {
        const created = await apiFetch<TeamSnippet>(`/api/teams/${teamId}/snippets`, {
          method: 'POST',
          body: JSON.stringify({
            title: snippetTitle.trim(),
            content: snippetContent.trim(),
          }),
        });
        setSnippets((prev) => [...prev, created]);
        triggerToast('Snippet added! 🚀');
      }
      setIsSnippetModalOpen(false);
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setIsSavingSnippet(false);
    }
  };

  const handleDeleteSnippet = async (snippetId: string, title: string) => {
    if (!teamId) return;
    if (!confirm(`Are you sure you want to delete snippet "${title}"?`)) return;

    setDeletingSnippetId(snippetId);
    try {
      await apiFetch<{ success: boolean }>(`/api/teams/${teamId}/snippets/${snippetId}`, {
        method: 'DELETE',
      });
      setSnippets((prev) => prev.filter((s) => s.team_snippet_id !== snippetId));
      triggerToast('Snippet deleted.');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setDeletingSnippetId(null);
    }
  };

  const handleCopySnippetText = async (content: string, title: string) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(content);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = content;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      triggerToast(`"${title}" copied to clipboard! 📋`);
    } catch (err) {
      console.error('Failed to copy snippet:', err);
      triggerToast('Could not copy to clipboard.');
    }
  };

  const handleUseSnippetAsPromo = (content: string, title: string) => {
    setTempPromoText(content);
    setIsEditingPromo(true);
    triggerToast(`"${title}" loaded into promo editor! Click Save to apply.`);
  };

  const handleOpenAddImage = () => {
    setIsImageModalOpen(true);
    if (pendingImage?.team_id === teamId) return; // Finish the earlier upload

    setPendingImage(null);
    setImageTitle('');
    setImageFile(null);
    setImageError(null);
  };

  const handleSelectImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    let error: string | null = null;
    if (file && !IMAGE_EXTENSIONS[file.type]) error = 'Choose a JPEG, PNG, or WebP image.';
    else if (file && file.size > MAX_IMAGE_BYTES) error = 'Images can be up to 5 MB.';

    setImageError(error);
    setImageFile(error ? null : file);
    if (error) e.target.value = '';
  };

  const handleSaveImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamId || !imageFile || !imageTitle.trim()) return;

    setIsSavingImage(true);
    setImageError(null);
    try {
      // The row takes one of the team's image slots, and storage only accepts a file that has one
      let image = pendingImage;
      if (!image) {
        image = await apiFetch<TeamImage>(`/api/teams/${teamId}/images`, {
          method: 'POST',
          body: JSON.stringify({
            title: imageTitle.trim(),
            imagePath: `${teamId}/${crypto.randomUUID()}.${IMAGE_EXTENSIONS[imageFile.type]}`,
          }),
        });
        setPendingImage(image);
      }

      const saved = image;
      const { error } = await supabase.storage
        .from('team-images')
        .upload(saved.image_path, imageFile, { contentType: imageFile.type });
      // 409 means an earlier try got through but its response was lost
      if (error && (error as { statusCode?: string }).statusCode !== '409') {
        console.error('Failed to upload image:', error);
        throw new Error('The upload failed. Try again, and it will use the same image slot.');
      }

      setImages((prev) => [...prev, saved]);
      setPendingImage(null);
      setIsImageModalOpen(false);
      triggerToast('Image added!');
    } catch (err: unknown) {
      setImageError((err as Error).message);
    } finally {
      setIsSavingImage(false);
    }
  };

  const handleCopyImage = async (image: TeamImage) => {
    try {
      // Safari needs the write to start within the click, so pass the promise itself
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': fetchAsPng(image.image_url) }),
      ]);
      triggerToast(`"${image.title}" copied to clipboard!`);
    } catch (err) {
      console.error('Failed to copy image:', err);
      triggerToast('Could not copy the image. Use Download instead.');
    }
  };

  const handleSetMainImage = async (imageId: string | null) => {
    if (!teamId) return;

    const busyId = imageId ?? team?.promo_image_id ?? null;
    setBusyImageId(busyId);
    try {
      await apiFetch<{ success: boolean }>(`/api/teams/${teamId}/promo-image`, {
        method: 'PATCH',
        body: JSON.stringify({ imageId }),
      });
      setTeam((prev) => (prev ? { ...prev, promo_image_id: imageId } : prev));
      triggerToast(imageId ? 'Main image updated! ⭐' : 'Main image removed.');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyImageId(null);
    }
  };

  const handleDeleteImage = async (image: TeamImage) => {
    if (!teamId) return;
    if (!confirm(`Are you sure you want to delete image "${image.title}"?`)) return;

    setBusyImageId(image.team_image_id);
    try {
      await apiFetch<{ success: boolean }>(`/api/teams/${teamId}/images/${image.team_image_id}`, {
        method: 'DELETE',
      });
      setImages((prev) => prev.filter((i) => i.team_image_id !== image.team_image_id));
      setTeam((prev) =>
        prev?.promo_image_id === image.team_image_id ? { ...prev, promo_image_id: null } : prev
      );
      triggerToast('Image deleted.');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyImageId(null);
    }
  };

  const renderImageActions = (image: TeamImage) => (
    <>
      <button
        onClick={() => handleCopyImage(image)}
        className="btn-primary btn-sm copy-btn"
        title="Copy image to clipboard"
      >
        <Copy size={13} />
        <span>Copy</span>
      </button>
      <a
        href={image.image_url}
        target="_blank"
        rel="noopener noreferrer"
        className="btn-icon"
        title="Open image"
        aria-label={`Open ${image.title}`}
      >
        <ExternalLink size={14} />
      </a>
      <a
        href={`${image.image_url}?download=`}
        className="btn-icon"
        title="Download image"
        aria-label={`Download ${image.title}`}
      >
        <Download size={14} />
      </a>
    </>
  );

  const handleOpenAddGroupModal = () => {
    setEditingGroup(null);
    setFormName('');
    setFormUrl('');
    setFormNotes('');
    setFormMemberCount('');
    setFormDays({
      Sunday: true,
      Monday: true,
      Tuesday: true,
      Wednesday: true,
      Thursday: true,
      Friday: true,
      Saturday: true,
    });
    setIsGroupModalOpen(true);
  };

  const handleOpenEditGroupModal = (group: FacebookGroup) => {
    setEditingGroup(group);
    setFormName(group.name);
    setFormUrl(group.group_url || '');
    setFormNotes(group.notes || '');
    setFormMemberCount(group.member_count != null ? String(group.member_count) : '');
    const daysMap: Record<DayOfWeek, boolean> = {
      Sunday: false,
      Monday: false,
      Tuesday: false,
      Wednesday: false,
      Thursday: false,
      Friday: false,
      Saturday: false,
    };
    group.allowed_days.forEach((d) => {
      daysMap[d] = true;
    });
    setFormDays(daysMap);
    setIsGroupModalOpen(true);
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamId || !user || !formName.trim()) return;

    setIsSavingGroup(true);
    setErrorMsg(null);

    const selectedAllowedDays = (Object.keys(formDays) as DayOfWeek[]).filter(
      (d) => formDays[d]
    );

    const parsedMemberCount = formMemberCount.trim() !== '' ? parseInt(formMemberCount, 10) : null;
    const memberCountPayload = parsedMemberCount !== null && !isNaN(parsedMemberCount) ? parsedMemberCount : null;

    try {
      if (editingGroup) {
        await apiFetch<{ success: boolean }>(
          `/api/groups/${editingGroup.facebook_group_id}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              name: formName,
              group_url: formUrl,
              notes: formNotes,
              member_count: memberCountPayload,
              allowed_days: selectedAllowedDays,
            }),
          }
        );
        triggerToast('Group updated! ✨');
      } else {
        await apiFetch<FacebookGroup>(`/api/teams/${teamId}/groups`, {
          method: 'POST',
          body: JSON.stringify({
            name: formName,
            group_url: formUrl,
            notes: formNotes,
            member_count: memberCountPayload,
            allowed_days: selectedAllowedDays,
          }),
        });
        triggerToast('Group added to team! 🚀');
      }

      setIsGroupModalOpen(false);
      const updatedGroups = await apiFetch<FacebookGroup[]>(
        `/api/teams/${teamId}/groups`
      );
      setGroups(updatedGroups);
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setIsSavingGroup(false);
    }
  };

  const handleOpenSettingsModal = () => {
    if (!team) return;
    setEditTeamName(team.name);
    setEditTeamDesc(team.description || '');
    setIsSettingsModalOpen(true);
  };

  const handleSaveTeamSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamId || !editTeamName.trim()) return;

    setIsSavingTeam(true);
    setErrorMsg(null);
    try {
      const updated = await apiFetch<Team>(`/api/teams/${teamId}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editTeamName,
          description: editTeamDesc,
        }),
      });
      setTeam((prev) => (prev ? { ...prev, ...updated } : prev));
      setIsSettingsModalOpen(false);
      triggerToast('Team workspace updated! ✨');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setIsSavingTeam(false);
    }
  };

  const handleDeleteTeamFromDashboard = async () => {
    if (!team) return;
    if (
      !confirm(
        `Are you sure you want to permanently delete workspace "${team.name}"? All Facebook groups, post logs, and members will be removed.`
      )
    ) {
      return;
    }

    try {
      await apiFetch<{ success: boolean }>(`/api/teams/${team.team_id}`, {
        method: 'DELETE',
      });
      navigate('/teams', { replace: true });
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleResetAllPosts = async () => {
    if (!team || !teamId) return;
    if (
      !confirm(
        `Are you sure you want to reset all post counts and clear all logged post history for workspace "${team.name}"? This action cannot be undone.`
      )
    ) {
      return;
    }

    setIsResettingPosts(true);
    setErrorMsg(null);
    try {
      await apiFetch<{ success: boolean }>(`/api/teams/${teamId}/posts`, {
        method: 'DELETE',
      });
      await loadDashboardData();
      triggerToast('All post counts and history reset! 🔄');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setIsResettingPosts(false);
    }
  };

  const handleResetGroupPosts = async (groupId: string, groupName: string) => {
    if (
      !confirm(
        `Are you sure you want to reset all post counts and clear history for group "${groupName}"? This action cannot be undone.`
      )
    ) {
      return;
    }

    setResettingGroupIds((prev) => ({ ...prev, [groupId]: true }));
    try {
      await apiFetch<{ success: boolean }>(`/api/groups/${groupId}/posts`, {
        method: 'DELETE',
      });
      await loadDashboardData();
      triggerToast(`Post history reset for "${groupName}"! 🔄`);
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setResettingGroupIds((prev) => {
        const next = { ...prev };
        delete next[groupId];
        return next;
      });
    }
  };

  const handleDeleteGroup = async (groupId: string, groupName: string) => {
    if (!confirm(`Are you sure you want to delete "${groupName}" from this team?`)) {
      return;
    }

    setDeletingGroupIds((prev) => ({ ...prev, [groupId]: true }));
    try {
      await apiFetch<{ success: boolean }>(`/api/groups/${groupId}`, {
        method: 'DELETE',
      });
      setGroups((prev) => prev.filter((g) => g.facebook_group_id !== groupId));
      triggerToast('Group deleted.');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setDeletingGroupIds((prev) => {
        const next = { ...prev };
        delete next[groupId];
        return next;
      });
    }
  };

  const handleMarkPosted = async (groupId: string) => {
    if (!teamId || !user || postingGroupIds[groupId]) return;

    setPostingGroupIds((prev) => ({ ...prev, [groupId]: true }));
    try {
      const newLog = await apiFetch<PostLog>(`/api/teams/${teamId}/posts`, {
        method: 'POST',
        body: JSON.stringify({ groupId, dateStr: todayStr }),
      });
      setTodayPosts((prev) => ({
        ...prev,
        [groupId]: [newLog, ...(prev[groupId] || [])],
      }));
      setLastPostedAt((prev) => ({ ...prev, [groupId]: newLog.created_at }));
      setPostCounts((prev) => ({
        ...prev,
        [groupId]: (prev[groupId] || 0) + 1,
      }));
      triggerToast('Post recorded! 🎉');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setPostingGroupIds((prev) => {
        const next = { ...prev };
        delete next[groupId];
        return next;
      });
    }
  };

  const handleUnmarkPosted = async (groupId: string) => {
    const logs = todayPosts[groupId];
    if (!logs || logs.length === 0 || unmarkingGroupIds[groupId]) return;

    const latestLog = logs[0];
    setUnmarkingGroupIds((prev) => ({ ...prev, [groupId]: true }));
    try {
      await apiFetch<{ success: boolean }>(`/api/posts/${latestLog.post_log_id}`, {
        method: 'DELETE',
      });
      setTodayPosts((prev) => {
        const groupLogs = (prev[groupId] || []).slice(1);
        const next = { ...prev };
        if (groupLogs.length > 0) {
          next[groupId] = groupLogs;
        } else {
          delete next[groupId];
        }
        return next;
      });
      setPostCounts((prev) => ({
        ...prev,
        [groupId]: Math.max(0, (prev[groupId] || 1) - 1),
      }));
      if (logs.length > 1) {
        setLastPostedAt((prev) => ({ ...prev, [groupId]: logs[1].created_at }));
      } else {
        // The previous post (if any) is from an earlier day, which isn't loaded here
        apiFetch<Record<string, string>>(`/api/teams/${teamId}/posts/last-posted`)
          .then(setLastPostedAt)
          .catch((err) => console.error('Failed to refresh last posted times:', err));
      }
      triggerToast('Last post unmarked. ↩');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message);
    } finally {
      setUnmarkingGroupIds((prev) => {
        const next = { ...prev };
        delete next[groupId];
        return next;
      });
    }
  };

  const activeDayName: DayOfWeek =
    selectedFilter === 'today'
      ? todayDayName
      : selectedFilter === 'all'
      ? todayDayName
      : selectedFilter;

  const filteredGroups = useMemo(() => {
    const list = groups.filter((group) => {
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchesName = group.name.toLowerCase().includes(query);
        const matchesNotes = group.notes?.toLowerCase().includes(query);
        const matchesCreator = group.creator_profile?.full_name?.toLowerCase().includes(query);
        if (!matchesName && !matchesNotes && !matchesCreator) {
          return false;
        }
      }

      if (selectedFilter !== 'all') {
        const allowsDay = group.allowed_days.includes(activeDayName);
        if (!allowsDay) return false;
      }

      if (showRestrictedOnly && !isRestricted(group)) return false;

      return true;
    });

    return list.sort((a, b) => {
      if (sortBy === 'restricted') {
        const diff = Number(isRestricted(b)) - Number(isRestricted(a));
        if (diff !== 0) return diff;
      } else if (sortBy === 'posted') {
        const diff = (postCounts[b.facebook_group_id] || 0) - (postCounts[a.facebook_group_id] || 0);
        if (diff !== 0) return diff;
      } else if (sortBy === 'recent') {
        // Newest first; never-posted groups ('' sorts lowest) go last. ISO timestamps compare as strings.
        const diff = (lastPostedAt[b.facebook_group_id] || '').localeCompare(lastPostedAt[a.facebook_group_id] || '');
        if (diff !== 0) return diff;
      } else if (sortBy === 'leastRecent') {
        // Oldest first; never-posted groups ('' sorts lowest) come first, as the most neglected
        const diff = (lastPostedAt[a.facebook_group_id] || '').localeCompare(lastPostedAt[b.facebook_group_id] || '');
        if (diff !== 0) return diff;
      }

      const countA = a.member_count ?? -1;
      const countB = b.member_count ?? -1;
      if (countB !== countA) {
        return countB - countA;
      }
      return a.name.localeCompare(b.name);
    });
  }, [groups, searchQuery, selectedFilter, activeDayName, showRestrictedOnly, sortBy, postCounts, lastPostedAt]);

  const stats = useMemo(() => {
    const progressGroups =
      selectedFilter === 'all' ? groups : groups.filter((g) => g.allowed_days.includes(activeDayName));
    const postedCount = progressGroups.filter((g) => (todayPosts[g.facebook_group_id] || []).length > 0).length;
    const totalCount = progressGroups.length;
    const progressPercent = totalCount > 0 ? Math.round((postedCount / totalCount) * 100) : 0;

    return { postedCount, totalCount, progressPercent };
  }, [groups, todayPosts, selectedFilter, activeDayName]);

  // Groups with at least one post this week (Mon-Sun) out of all groups that allow posting on any day.
  // Groups with no allowed days can never be posted in, so they are left out of both counts.
  // Today's posts come from todayPosts so marking/unmarking updates the bar without a refetch.
  const weekStats = useMemo(() => {
    if (!weekPosted) return null;
    const postedIds = new Set(Object.keys(todayPosts).filter((id) => todayPosts[id].length > 0));
    for (const { dateStr } of weekDates) {
      if (dateStr !== todayStr) (weekPosted[dateStr] || []).forEach((id) => postedIds.add(id));
    }
    const postableGroups = groups.filter((g) => g.allowed_days.length > 0);
    const postedCount = postableGroups.filter((g) => postedIds.has(g.facebook_group_id)).length;
    const totalCount = postableGroups.length;
    const progressPercent = totalCount > 0 ? Math.round((postedCount / totalCount) * 100) : 0;
    return { postedCount, totalCount, progressPercent };
  }, [groups, todayPosts, weekPosted, weekDates, todayStr]);

  if (isAuthLoading || (isLoadingDashboard && !team)) {
    return (
      <div className="app-container">
        <div className="page-loading-state">
          <Loader2 size={36} className="spin text-accent" />
          <p style={{ marginTop: '12px', color: 'var(--text-secondary)' }}>
            Loading team dashboard...
          </p>
        </div>
      </div>
    );
  }

  if (!team) {
    return (
      <div className="app-container">
        <HeaderBar />
        <div className="empty-teams-card">
          <AlertCircle size={36} className="text-accent" style={{ margin: '0 auto 12px auto' }} />
          <h3 className="empty-title">Team Not Found</h3>
          <p className="empty-subtitle">
            {errorMsg || 'This team workspace could not be found or you are not a member.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-container">
      <HeaderBar
        currentTeam={team}
        onOpenMembersModal={() => setIsMembersModalOpen(true)}
        onOpenSettingsModal={handleOpenSettingsModal}
      />

      {toastMessage && (
        <div className="toast">
          <span>{toastMessage}</span>
        </div>
      )}

      {errorMsg && (
        <div className="alert-banner alert-error" style={{ marginBottom: '16px' }}>
          <AlertCircle size={16} />
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} className="btn-icon" style={{ marginLeft: 'auto' }}>
            <X size={14} />
          </button>
        </div>
      )}

      <main className="dashboard-content">
        <div className="dashboard-hero-header">
          <div className="dashboard-hero-left">
            <div className="dashboard-team-icon">
              <Layers size={22} />
            </div>
            <div>
              <div className="dashboard-team-title-row">
                <h2 className="dashboard-team-title">{team.name}</h2>
                {team.user_role && (
                  <span className={`role-badge role-${team.user_role}`}>
                    {team.user_role.toUpperCase()}
                  </span>
                )}
              </div>
              {team.description && (
                <p className="dashboard-team-desc">{team.description}</p>
              )}
            </div>
          </div>

          {isAdmin && (
            <button
              onClick={handleOpenSettingsModal}
              className="btn-secondary btn-sm"
              title="Edit Team Workspace Settings"
            >
              <Edit3 size={14} />
              <span>Workspace Settings</span>
            </button>
          )}
        </div>

        <section className="promo-text-card">
          <div className="promo-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Share2 size={18} className="text-accent" />
              <h3 className="section-title">Team Promo Post Copy</h3>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {isEditingPromo ? (
                <>
                  <button
                    onClick={() => {
                      setTempPromoText(promoText);
                      setIsEditingPromo(false);
                    }}
                    className="btn-secondary btn-sm"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSavePromoText}
                    disabled={isSavingPromo}
                    className="btn-primary btn-sm"
                  >
                    {isSavingPromo ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
                    <span>Save</span>
                  </button>
                </>
              ) : (
                <>
                  {isAdmin && (
                    <button
                      onClick={() => setIsEditingPromo(true)}
                      className="btn-secondary btn-sm"
                      title="Edit promo template"
                    >
                      <Edit3 size={14} />
                      <span>Edit Copy</span>
                    </button>
                  )}
                  <button
                    onClick={handleCopyPromoText}
                    className="btn-primary btn-sm copy-btn"
                    title="Copy to clipboard"
                  >
                    <Copy size={14} />
                    <span>Copy Text</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {isEditingPromo ? (
            <textarea
              rows={4}
              value={tempPromoText}
              onChange={(e) => setTempPromoText(e.target.value)}
              placeholder="Enter your team's promo copy template here..."
              className="textarea-field promo-edit-textarea"
              autoFocus
            />
          ) : (
            <div className="promo-preview-box" onClick={handleCopyPromoText} title="Click to copy">
              <p className="promo-preview-text">
                {promoText || 'No promo text set yet. Click "Edit Copy" to add your promo message!'}
              </p>
            </div>
          )}

          {mainImage && (
            <div className="main-image">
              <img src={mainImage.image_url} alt={mainImage.title} className="main-image-img" />
              <div className="snippet-active-actions">{renderImageActions(mainImage)}</div>
            </div>
          )}
        </section>

        <section className="snippets-section-card">
          <div className="snippets-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FileText size={18} className="text-accent" />
              <h3 className="section-title">Saved Texts & Alternate Copies</h3>
              <span className="snippets-count-badge">{snippets.length}</span>
            </div>

            <button
              onClick={handleOpenAddSnippet}
              className="btn-primary btn-sm"
              title="Add a new saved text or alternate copy"
            >
              <Plus size={14} />
              <span>Add Text</span>
            </button>
          </div>

          {snippets.length === 0 ? (
            <div className="snippets-empty-box">
              {snippetsFailed ? (
                <p className="load-error" role="alert">
                  Could not load saved texts. Refresh the page to try again.
                </p>
              ) : (
                <p className="snippets-empty-text">
                  No snippets saved yet. Save alternate promo translations, campaign variants, or common replies for your team!
                </p>
              )}
            </div>
          ) : (
            <div className="snippets-tabs-layout">
              <div className="snippets-pills-bar">
                {snippets.map((snippet) => {
                  const isSelected = activeSnippet?.team_snippet_id === snippet.team_snippet_id;
                  return (
                    <button
                      key={snippet.team_snippet_id}
                      onClick={() => setSelectedSnippetId(snippet.team_snippet_id)}
                      className={`snippet-pill-tab ${isSelected ? 'active' : ''}`}
                      type="button"
                    >
                      <span className="snippet-pill-title">{snippet.title}</span>
                    </button>
                  );
                })}
              </div>

              {activeSnippet && (
                <div className="snippet-active-card">
                  <div className="snippet-active-toolbar">
                    <span className="snippet-active-title">{activeSnippet.title}</span>

                    <div className="snippet-active-actions">
                      <button
                        onClick={() => handleCopySnippetText(activeSnippet.content, activeSnippet.title)}
                        className="btn-primary btn-sm copy-btn"
                        title="Copy to clipboard"
                      >
                        <Copy size={13} />
                        <span>Copy</span>
                      </button>
                      {isAdmin && (
                        <>
                          <button
                            onClick={() => handleUseSnippetAsPromo(activeSnippet.content, activeSnippet.title)}
                            className="btn-secondary btn-sm"
                            title="Load into Main Promo Post Copy"
                          >
                            <Share2 size={13} />
                            <span>Use as Promo</span>
                          </button>
                          <button
                            onClick={() => handleOpenEditSnippet(activeSnippet)}
                            className="btn-secondary btn-sm"
                            title="Edit text"
                          >
                            <Edit3 size={13} />
                            <span>Edit</span>
                          </button>
                          <button
                            onClick={() => handleDeleteSnippet(activeSnippet.team_snippet_id, activeSnippet.title)}
                            disabled={deletingSnippetId === activeSnippet.team_snippet_id}
                            className="btn-icon text-danger"
                            title="Delete text"
                          >
                            {deletingSnippetId === activeSnippet.team_snippet_id ? (
                              <Loader2 size={14} className="spin" />
                            ) : (
                              <Trash2 size={14} />
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div
                    className="promo-preview-box"
                    onClick={() => handleCopySnippetText(activeSnippet.content, activeSnippet.title)}
                    title="Click to copy"
                  >
                    <p className="promo-preview-text">{activeSnippet.content}</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="snippets-section-card">
          <div className="snippets-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ImageIcon size={18} className="text-accent" />
              <h3 className="section-title">Promo Images</h3>
              {!imagesFailed && (
                <span className="snippets-count-badge">
                  {images.length} of {MAX_IMAGES} used
                </span>
              )}
            </div>

            <button
              onClick={handleOpenAddImage}
              className="btn-primary btn-sm"
              disabled={isImageLimitReached}
              title={isImageLimitReached ? `Limit of ${MAX_IMAGES} images reached` : 'Add a promo image'}
            >
              <Plus size={14} />
              <span>Add Image</span>
            </button>
          </div>

          <p className="image-disclaimer">
            <AlertCircle size={14} />
            <span>{IMAGE_DISCLAIMER}</span>
          </p>

          {isImageLimitReached && (
            <p className="load-error image-limit" role="status">
              Your team has reached its limit of {MAX_IMAGES} images.{' '}
              {isAdmin ? 'Delete one to add another.' : 'Ask a team admin to delete one to add another.'}
            </p>
          )}

          {images.length === 0 ? (
            <div className="snippets-empty-box">
              {imagesFailed ? (
                <p className="load-error" role="alert">
                  Could not load images. Refresh the page to try again.
                </p>
              ) : (
                <p className="snippets-empty-text">
                  No images yet. Add flyers, photos, or graphics for your team to post!
                </p>
              )}
            </div>
          ) : (
            <div className="image-grid">
              {images.map((image) => {
                const isMain = image.team_image_id === team?.promo_image_id;
                const isBusy = busyImageId === image.team_image_id;
                return (
                  <div key={image.team_image_id} className="image-card">
                    <img src={image.image_url} alt={image.title} className="image-thumb" loading="lazy" />
                    <div className="image-card-title">
                      <span className="snippet-pill-title">{image.title}</span>
                      {isMain && <span className="snippets-count-badge">Main</span>}
                    </div>
                    <div className="snippet-active-actions image-card-actions">
                      {renderImageActions(image)}
                      {isAdmin && (
                        <>
                          <button
                            onClick={() => handleSetMainImage(isMain ? null : image.team_image_id)}
                            disabled={isBusy}
                            className="btn-icon"
                            title={isMain ? 'Remove as main image' : 'Set as main image'}
                            aria-label={isMain ? 'Remove as main image' : 'Set as main image'}
                          >
                            <Star size={14} fill={isMain ? 'currentColor' : 'none'} />
                          </button>
                          <button
                            onClick={() => handleDeleteImage(image)}
                            disabled={isBusy}
                            className="btn-icon text-danger"
                            title="Delete image"
                            aria-label={`Delete ${image.title}`}
                          >
                            {isBusy ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="controls-section">
          <div className="day-tabs-scroll">
            <div className="day-tabs-container">
              <button
                onClick={() => setSelectedFilter('today')}
                className={`day-tab ${selectedFilter === 'today' ? 'active' : ''}`}
              >
                <Calendar size={14} />
                <span>Today ({todayDayName.slice(0, 3)})</span>
              </button>

              <button
                onClick={() => setSelectedFilter('all')}
                className={`day-tab ${selectedFilter === 'all' ? 'active' : ''}`}
              >
                <span>All Groups</span>
              </button>

              <div className="day-tab-divider" />

              {DAYS_OF_WEEK.map((day) => (
                <button
                  key={day}
                  onClick={() => setSelectedFilter(day)}
                  className={`day-tab ${selectedFilter === day ? 'active' : ''}`}
                >
                  <span>{day.slice(0, 3)}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="filter-actions-bar">
            <div className="search-input-wrapper">
              <Search size={16} className="search-icon" />
              <input
                type="text"
                placeholder="Search groups, notes, creator..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="search-input"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="btn-clear-search">
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="filter-options">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="select-field sort-select"
                aria-label="Sort groups"
              >
                <option value="members">Most members</option>
                <option value="restricted">Restrictions first</option>
                <option value="posted">Most posted</option>
                <option value="recent">Recently posted</option>
                <option value="leastRecent">Least recently posted</option>
              </select>

              <label className="toggle-label">
                <input
                  type="checkbox"
                  checked={showRestrictedOnly}
                  onChange={(e) => setShowRestrictedOnly(e.target.checked)}
                />
                <span>Restricted Only</span>
              </label>

              {isAdmin && (
                <button
                  onClick={handleResetAllPosts}
                  disabled={isResettingPosts}
                  className="btn-secondary btn-sm"
                  title="Reset all post counts & history for this workspace"
                >
                  {isResettingPosts ? <Loader2 size={14} className="spin" /> : <RotateCcw size={14} />}
                  <span>Reset Counts</span>
                </button>
              )}

              <button onClick={handleOpenAddGroupModal} className="btn-primary btn-sm add-group-btn">
                <Plus size={16} />
                <span>Add Group</span>
              </button>
            </div>
          </div>

          <div className="progress-banner">
            <div className="progress-info">
              <span className="progress-label">
                {selectedFilter === 'today'
                  ? "Today's Progress"
                  : selectedFilter === 'all'
                  ? 'All Groups Progress'
                  : `${activeDayName}'s Progress`}
              </span>
              <span className="progress-counts">
                {stats.postedCount} of {stats.totalCount} groups posted ({stats.progressPercent}%)
              </span>
            </div>
            <div className="progress-track">
              <div
                className="progress-bar-fill"
                style={{ width: `${stats.progressPercent}%` }}
              />
            </div>
            {weekStats && (
              <>
                <div className="progress-info progress-info-week">
                  <span className="progress-label">This Week's Progress (Mon–Sun)</span>
                  <span className="progress-counts">
                    {weekStats.postedCount} of {weekStats.totalCount} groups posted ({weekStats.progressPercent}%)
                  </span>
                </div>
                <div className="progress-track">
                  <div
                    className="progress-bar-fill"
                    style={{ width: `${weekStats.progressPercent}%` }}
                  />
                </div>
              </>
            )}
          </div>
        </section>

        <section className="groups-section">
          {filteredGroups.length === 0 ? (
            <div className="empty-groups-state">
              <div className="empty-icon-circle">
                <Calendar size={32} className="text-accent" />
              </div>
              <h4 className="empty-title">No groups found</h4>
              <p className="empty-subtitle">
                {groups.length === 0
                  ? 'Get started by adding your first Facebook group to this team!'
                  : 'No groups match your current filter or day selection.'}
              </p>
              {groups.length === 0 && (
                <button
                  onClick={handleOpenAddGroupModal}
                  className="btn-primary"
                  style={{ marginTop: '14px' }}
                >
                  <Plus size={16} />
                  <span>Add First Facebook Group</span>
                </button>
              )}
            </div>
          ) : (
            <div className="groups-list">
              {filteredGroups.map((group) => {
                const groupTodayLogs = todayPosts[group.facebook_group_id] || [];
                const isPostedToday = groupTodayLogs.length > 0;
                const latestLog = groupTodayLogs[0] || null;
                const totalGroupPosts = postCounts[group.facebook_group_id] || 0;
                const creatorName =
                  group.creator_profile?.full_name ||
                  group.creator_profile?.email?.split('@')[0] ||
                  'Team';
                const latestPosterName =
                  latestLog?.poster_profile?.full_name ||
                  latestLog?.poster_profile?.email?.split('@')[0] ||
                  'Team Member';
                const latestPostedTime = latestLog
                  ? new Date(latestLog.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : null;

                return (
                  <div
                    key={group.facebook_group_id}
                    className={`group-card ${isPostedToday ? 'group-posted' : ''}`}
                  >
                    <div className="group-card-main">
                      <div className="group-header-line">
                        <h4 className="group-name">{group.name}</h4>
                        {group.group_url && (
                          <a
                            href={group.group_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group-url-badge"
                            title="Open on Facebook"
                          >
                            <span>Open</span>
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </div>

                      {group.notes && (
                        <div className="group-notes-box">
                          <AlertCircle size={14} className="notes-icon" />
                          <span>{group.notes}</span>
                        </div>
                      )}

                      <div className="group-meta-row">
                        <span className="meta-chip creator-chip" title="Added to team by">
                          Added by {creatorName}
                        </span>

                        {group.member_count != null && (
                          <span className="meta-chip member-chip" title="Group members">
                            <Users size={12} />
                            <span>{group.member_count.toLocaleString()} members</span>
                          </span>
                        )}

                        <button
                          onClick={() => setHistoryDrawerGroup(group)}
                          className="meta-chip history-chip"
                          title="View complete post history"
                        >
                          <History size={12} />
                          <span>{totalGroupPosts} {totalGroupPosts === 1 ? 'post' : 'posts'} logged</span>
                        </button>

                        <div className="group-days-chips">
                          {DAYS_OF_WEEK.map((day) => {
                            const allowed = group.allowed_days.includes(day);
                            return (
                              <span
                                key={day}
                                className={`day-chip ${allowed ? 'day-chip-active' : 'day-chip-inactive'}`}
                              >
                                {day.slice(0, 1)}
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      {isPostedToday && (
                        <div className="posted-status-badge">
                          <Check size={14} />
                          <span>
                            {groupTodayLogs.length === 1
                              ? `Posted today by ${latestPosterName} at ${latestPostedTime}`
                              : `Posted ${groupTodayLogs.length}x today (latest by ${latestPosterName} at ${latestPostedTime})`}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="group-actions-col">
                      <div className="group-post-actions">
                        {isPostedToday ? (
                          <>
                            <button
                              onClick={() => handleUnmarkPosted(group.facebook_group_id)}
                              disabled={
                                unmarkingGroupIds[group.facebook_group_id] ||
                                postingGroupIds[group.facebook_group_id]
                              }
                              className="btn-undo-post"
                              title="Undo last logged post for today (LIFO)"
                            >
                              {unmarkingGroupIds[group.facebook_group_id] ? (
                                <Loader2 size={14} className="spin" />
                              ) : (
                                <Undo size={14} />
                              )}
                              <span>Undo</span>
                            </button>
                            <button
                              onClick={() => handleMarkPosted(group.facebook_group_id)}
                              disabled={
                                postingGroupIds[group.facebook_group_id] ||
                                unmarkingGroupIds[group.facebook_group_id]
                              }
                              className="btn-mark-posted btn-mark-posted-again"
                              title="Log another post for this group today"
                            >
                              {postingGroupIds[group.facebook_group_id] ? (
                                <Loader2 size={14} className="spin" />
                              ) : (
                                <Plus size={14} />
                              )}
                              <span>
                                {postingGroupIds[group.facebook_group_id]
                                  ? 'Logging...'
                                  : 'Post Again'}
                              </span>
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => handleMarkPosted(group.facebook_group_id)}
                            disabled={postingGroupIds[group.facebook_group_id]}
                            className="btn-mark-posted"
                            title="Mark this group as posted for today"
                          >
                            {postingGroupIds[group.facebook_group_id] ? (
                              <Loader2 size={16} className="spin" />
                            ) : (
                              <Check size={16} />
                            )}
                            <span>
                              {postingGroupIds[group.facebook_group_id]
                                ? 'Logging...'
                                : 'Mark Posted'}
                            </span>
                          </button>
                        )}
                      </div>

                      <div className="group-manage-btns">
                        {isAdmin && totalGroupPosts > 0 && (
                          <button
                            onClick={() =>
                              handleResetGroupPosts(group.facebook_group_id, group.name)
                            }
                            disabled={resettingGroupIds[group.facebook_group_id]}
                            className="btn-icon"
                            title={`Reset post counts for "${group.name}"`}
                          >
                            {resettingGroupIds[group.facebook_group_id] ? (
                              <Loader2 size={14} className="spin" />
                            ) : (
                              <RotateCcw size={14} />
                            )}
                          </button>
                        )}
                        {isAdmin && (
                          <>
                            <button
                              onClick={() => handleOpenEditGroupModal(group)}
                              className="btn-icon"
                              title="Edit group"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              onClick={() =>
                                handleDeleteGroup(group.facebook_group_id, group.name)
                              }
                              disabled={deletingGroupIds[group.facebook_group_id]}
                              className="btn-icon btn-danger-soft"
                              title="Delete group"
                            >
                              {deletingGroupIds[group.facebook_group_id] ? (
                                <Loader2 size={14} className="spin" />
                              ) : (
                                <Trash2 size={14} />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {isGroupModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-content modal-md">
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Sparkles size={22} className="text-accent" />
                <div>
                  <h2 className="modal-title">
                    {editingGroup ? 'Edit Facebook Group' : 'Add Facebook Group'}
                  </h2>
                  <p className="modal-subtitle">Team: {team.name}</p>
                </div>
              </div>
              <button onClick={() => setIsGroupModalOpen(false)} className="btn-close">
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveGroup}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="form-label">Group Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Local Community Events & Fairs"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="input-field"
                    autoFocus
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Facebook Group URL (Optional)</label>
                  <input
                    type="url"
                    placeholder="https://facebook.com/groups/..."
                    value={formUrl}
                    onChange={(e) => setFormUrl(e.target.value)}
                    className="input-field"
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Posting Rules / Notes (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. Only post in weekly admin promo thread"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    className="input-field"
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Member Count (Optional)</label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 15000"
                    value={formMemberCount}
                    onChange={(e) => setFormMemberCount(e.target.value)}
                    className="input-field"
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Allowed Posting Days</label>
                  <div className="days-checkbox-grid">
                    {DAYS_OF_WEEK.map((day) => (
                      <label key={day} className="day-checkbox-label">
                        <input
                          type="checkbox"
                          checked={formDays[day]}
                          onChange={(e) =>
                            setFormDays((prev) => ({
                              ...prev,
                              [day]: e.target.checked,
                            }))
                          }
                        />
                        <span>{day}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setIsGroupModalOpen(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingGroup || !formName.trim()}
                  className="btn-primary"
                >
                  {isSavingGroup ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>{editingGroup ? 'Update Group' : 'Add Group'}</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isMembersModalOpen && (
        <TeamMembersModal
          teamId={team.team_id}
          teamName={team.name}
          currentUserRole={team.user_role || 'member'}
          isOpen={true}
          onClose={() => setIsMembersModalOpen(false)}
        />
      )}

      {historyDrawerGroup && (
        <PostHistoryDrawer
          group={historyDrawerGroup}
          currentUserRole={team.user_role || 'member'}
          isOpen={true}
          onClose={() => setHistoryDrawerGroup(null)}
          onPostDeleted={() => loadDashboardData()}
        />
      )}

      {isSettingsModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-content modal-md">
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Edit3 size={22} className="text-accent" />
                <div>
                  <h2 className="modal-title">Team Workspace Settings</h2>
                  <p className="modal-subtitle">Manage workspace details and preferences</p>
                </div>
              </div>
              <button onClick={() => setIsSettingsModalOpen(false)} className="btn-close">
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveTeamSettings}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="form-label">Team Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ed's Lawn Services or Greek Festival 2026"
                    value={editTeamName}
                    onChange={(e) => setEditTeamName(e.target.value)}
                    className="input-field"
                    autoFocus
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Description (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. Social media promotion team for business or festival"
                    value={editTeamDesc}
                    onChange={(e) => setEditTeamDesc(e.target.value)}
                    className="input-field"
                  />
                </div>

                <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1px solid var(--border-glass)' }}>
                  <h4 style={{ color: 'var(--accent-rose)', fontSize: '0.9rem', marginBottom: '6px' }}>
                    Danger Zone
                  </h4>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginBottom: '12px' }}>
                    Reset all post logging history, or permanently delete this workspace.
                  </p>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={handleResetAllPosts}
                      disabled={isResettingPosts}
                      className="btn-secondary"
                      style={{ color: 'var(--accent-amber)', borderColor: 'rgba(245, 158, 11, 0.3)' }}
                    >
                      {isResettingPosts ? <Loader2 size={14} className="spin" /> : <RotateCcw size={14} style={{ marginRight: '6px' }} />}
                      <span>Reset Post Counts</span>
                    </button>
                    {team?.user_role === 'owner' && (
                      <button
                        type="button"
                        onClick={handleDeleteTeamFromDashboard}
                        className="btn-secondary"
                        style={{ color: 'var(--accent-rose)', borderColor: 'rgba(244, 63, 94, 0.3)' }}
                      >
                        <Trash2 size={14} style={{ marginRight: '6px' }} />
                        <span>Delete Workspace</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setIsSettingsModalOpen(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingTeam || !editTeamName.trim()}
                  className="btn-primary"
                >
                  {isSavingTeam ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save Changes</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isImageModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-content modal-md">
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ImageIcon size={22} className="text-accent" />
                <div>
                  <h2 className="modal-title">Add Promo Image</h2>
                  <p className="modal-subtitle">
                    JPEG, PNG, or WebP, up to 5 MB. Each team can have up to {MAX_IMAGES} images.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsImageModalOpen(false)}
                className="btn-icon"
                title="Close"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveImage}>
              <div className="modal-body">
                <div className="input-group">
                  <label className="input-label" htmlFor="imageTitle">
                    Image Title *
                  </label>
                  <input
                    id="imageTitle"
                    type="text"
                    required
                    maxLength={150}
                    value={imageTitle}
                    onChange={(e) => setImageTitle(e.target.value)}
                    disabled={pendingImage !== null}
                    placeholder="e.g. Main Flyer, Spanish Flyer, Stage Photo..."
                    className="input-field"
                    autoFocus
                  />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="imageFile">
                    Image File *
                  </label>
                  <input
                    id="imageFile"
                    type="file"
                    accept={Object.keys(IMAGE_EXTENSIONS).join(',')}
                    onChange={handleSelectImageFile}
                    disabled={pendingImage !== null}
                    className="input-field"
                  />
                </div>

                {imagePreviewUrl && (
                  <img src={imagePreviewUrl} alt="Preview" className="image-preview" />
                )}

                {imageError && (
                  <p className="load-error" role="alert">
                    {imageError}
                  </p>
                )}

                <p className="image-disclaimer">
                  <AlertCircle size={14} />
                  <span>{IMAGE_DISCLAIMER}</span>
                </p>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setIsImageModalOpen(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingImage || !imageTitle.trim() || !imageFile}
                  className="btn-primary"
                >
                  {isSavingImage ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      <span>Uploading...</span>
                    </>
                  ) : (
                    <span>{pendingImage ? 'Try Again' : 'Add Image'}</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isSnippetModalOpen && (
        <div className="modal-backdrop">
          <div className="modal-content modal-md">
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <FileText size={22} className="text-accent" />
                <div>
                  <h2 className="modal-title">
                    {editingSnippet ? 'Edit Snippet' : 'Add New Snippet'}
                  </h2>
                  <p className="modal-subtitle">
                    Alternate promo versions (translations, campaigns), common replies, FAQs, or event copy.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsSnippetModalOpen(false)}
                className="btn-icon"
                title="Close"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveSnippet}>
              <div className="modal-body">
                <div className="input-group">
                  <label className="input-label" htmlFor="snippetTitle">
                    Snippet Title *
                  </label>
                  <input
                    id="snippetTitle"
                    type="text"
                    required
                    value={snippetTitle}
                    onChange={(e) => setSnippetTitle(e.target.value)}
                    placeholder="e.g. Spanish Promo, Holiday Special, Pricing FAQ..."
                    className="input-field"
                    autoFocus
                  />
                </div>

                <div className="input-group">
                  <label className="input-label" htmlFor="snippetContent">
                    Snippet Text Content *
                  </label>
                  <textarea
                    id="snippetContent"
                    rows={6}
                    required
                    value={snippetContent}
                    onChange={(e) => setSnippetContent(e.target.value)}
                    placeholder="Paste or write your copy template here..."
                    className="textarea-field"
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  onClick={() => setIsSnippetModalOpen(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingSnippet || !snippetTitle.trim() || !snippetContent.trim()}
                  className="btn-primary"
                >
                  {isSavingSnippet ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>{editingSnippet ? 'Update Snippet' : 'Save Snippet'}</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
