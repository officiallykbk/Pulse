import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/services/supabase';
import {
  approveVideo,
  banUser,
  bulkApproveVideos,
  bulkAssignCategory,
  bulkDeleteVideos,
  deleteCommentAsAdmin,
  deleteVideoAsAdmin,
  getCreatorPayoutRequestsForAdmin,
  getPendingReviewVideos,
  getProfilesForModeration,
  getRecentComments,
  getSafetyReports,
  getVideosForModeration,
  processCreatorPayoutRequest,
  rejectVideo,
  runAutomatedContentTriage,
  setCreatorVerified,
  unbanUser,
  updateVideoCategoryAndTags,
  updateSafetyReportStatus,
  type ModerationComment,
  type PendingVideo,
  type SafetyReportRecord,
} from '@/services/adminModeration';
import type { CreatorPayoutRequest, Profile } from '@/types';
import type { PayoutStatusFilter } from './AdminPayoutsTab';
import type { VideoStatusFilter } from './AdminVideoFiltersBar';

export type AdminTab = 'reports' | 'videos' | 'comments' | 'users' | 'payouts';

/** Manages admin role verification, tab state, and moderation actions for videos, comments, and users. */
export function useAdminModeration() {
  const [currentAdminId, setCurrentAdminId] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [loadingRole, setLoadingRole] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>('videos');

  // Video moderation state
  const [pendingVideos, setPendingVideos] = useState<PendingVideo[]>([]);
  const [loadingVideos, setLoadingVideos] = useState(false);
  const [videoStatusFilter, setVideoStatusFilter] = useState<VideoStatusFilter>('pending_review');
  const [videoCategoryFilter, setVideoCategoryFilter] = useState<string>('all');
  const [videoSearchQuery, setVideoSearchQuery] = useState('');
  const [selectedVideoIds, setSelectedVideoIds] = useState<Set<string>>(new Set());
  const [processingVideoId, setProcessingVideoId] = useState<string | null>(null);

  // Comment moderation state
  const [comments, setComments] = useState<ModerationComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);

  // User moderation state
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [processingUserId, setProcessingUserId] = useState<string | null>(null);

  // Safety report state
  const [reports, setReports] = useState<SafetyReportRecord[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [processingReportId, setProcessingReportId] = useState<string | null>(null);
  const [runningTriage, setRunningTriage] = useState(false);

  // Creator payout state
  const [payouts, setPayouts] = useState<CreatorPayoutRequest[]>([]);
  const [loadingPayouts, setLoadingPayouts] = useState(false);
  const [payoutStatusFilter, setPayoutStatusFilter] = useState<PayoutStatusFilter>('all');
  const [processingPayoutId, setProcessingPayoutId] = useState<string | null>(null);

  const loadReports = async () => {
    setLoadingReports(true);
    try {
      setReports(await getSafetyReports());
    } catch {
      toast.error('Failed to load safety reports');
    } finally {
      setLoadingReports(false);
    }
  };

  const loadPayouts = async (status = payoutStatusFilter) => {
    if (typeof getCreatorPayoutRequestsForAdmin !== 'function') return;
    setLoadingPayouts(true);
    try {
      setPayouts(await getCreatorPayoutRequestsForAdmin(status));
    } catch {
      toast.error('Failed to load payout requests');
    } finally {
      setLoadingPayouts(false);
    }
  };

  const loadVideos = async (
    status = videoStatusFilter,
    category = videoCategoryFilter,
    search = videoSearchQuery
  ) => {
    setLoadingVideos(true);
    try {
      if (status === 'pending_review' && category === 'all' && !search && typeof getPendingReviewVideos === 'function') {
        const data = await getPendingReviewVideos();
        setPendingVideos(data);
      } else if (typeof getVideosForModeration === 'function') {
        const data = await getVideosForModeration({
          status,
          category: category !== 'all' ? category : undefined,
          searchQuery: search,
        });
        setPendingVideos(data);
      } else {
        const data = await getPendingReviewVideos();
        setPendingVideos(data);
      }
    } catch {
      toast.error('Failed to load videos');
    } finally {
      setLoadingVideos(false);
    }
  };

  useEffect(() => {
    let active = true;
    const checkRole = async () => {
      try {
        const res = await supabase?.auth?.getUser?.();
        const user = res?.data?.user;
        if (!active) return;
        if (!user) {
          setIsAdmin(false);
          setLoadingRole(false);
          return;
        }
        setCurrentAdminId(user.id);

        const { data: profile } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', user.id)
          .maybeSingle();

        if (!active) return;
        const userIsAdmin = profile?.role === 'admin' || profile?.role === 'moderator';
        setIsAdmin(userIsAdmin);
        setLoadingRole(false);

        if (userIsAdmin) {
          void Promise.all([
            loadReports(),
            loadVideos('pending_review', 'all', ''),
            loadPayouts('all'),
          ]);
        }
      } catch {
        if (active) {
          setIsAdmin(false);
          setLoadingRole(false);
        }
      }
    };
    void checkRole();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadComments = async () => {
    setLoadingComments(true);
    try {
      const data = await getRecentComments();
      setComments(data);
    } catch {
      toast.error('Failed to load comments');
    } finally {
      setLoadingComments(false);
    }
  };

  const loadProfiles = async (query = userSearchQuery) => {
    setLoadingProfiles(true);
    try {
      const data = await getProfilesForModeration(query);
      setProfiles(data);
    } catch {
      toast.error('Failed to load users');
    } finally {
      setLoadingProfiles(false);
    }
  };

  const handleTabChange = (tab: AdminTab) => {
    setActiveTab(tab);
    if (tab === 'reports') void loadReports();
    if (tab === 'videos') void loadVideos();
    if (tab === 'comments') void loadComments();
    if (tab === 'users') void loadProfiles();
    if (tab === 'payouts') void loadPayouts();
  };

  const handleMarkPayoutProcessing = async (requestId: string) => {
    setProcessingPayoutId(requestId);
    try {
      const updated = await processCreatorPayoutRequest(requestId, 'processing');
      setPayouts((prev) =>
        prev.map((p) => (p.id === requestId ? { ...p, ...updated, creator: p.creator } : p))
      );
      toast.success('Payout marked as processing');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update payout');
    } finally {
      setProcessingPayoutId(null);
    }
  };

  const handleMarkPayoutPaid = async (requestId: string, paidReference: string): Promise<boolean> => {
    if (!paidReference.trim()) {
      toast.error('Enter the MoMo transaction reference');
      return false;
    }
    setProcessingPayoutId(requestId);
    try {
      const updated = await processCreatorPayoutRequest(requestId, 'paid', {
        paidReference: paidReference.trim(),
      });
      setPayouts((prev) =>
        prev.map((p) => (p.id === requestId ? { ...p, ...updated, creator: p.creator } : p))
      );
      toast.success('Payout marked as paid');
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not mark payout as paid');
      return false;
    } finally {
      setProcessingPayoutId(null);
    }
  };

  const handleRejectPayout = async (requestId: string, reason: string): Promise<boolean> => {
    if (!reason.trim()) {
      toast.error('Enter a reason for declining the payout');
      return false;
    }
    setProcessingPayoutId(requestId);
    try {
      const updated = await processCreatorPayoutRequest(requestId, 'rejected', {
        adminNote: reason.trim(),
      });
      setPayouts((prev) =>
        prev.map((p) => (p.id === requestId ? { ...p, ...updated, creator: p.creator } : p))
      );
      toast('Payout declined and balance returned to creator');
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not decline payout');
      return false;
    } finally {
      setProcessingPayoutId(null);
    }
  };

  const handleUpdateReportStatus = async (
    report: SafetyReportRecord,
    status: 'reviewed' | 'dismissed'
  ) => {
    setProcessingReportId(report.id);
    try {
      await updateSafetyReportStatus(report.id, report.case_id, status);
      setReports((current) => current.map((item) => (
        item.id === report.id ? { ...item, status } : item
      )));
      toast.success(status === 'reviewed' ? 'Report marked reviewed' : 'Report dismissed');
    } catch {
      toast.error('Could not update safety report');
    } finally {
      setProcessingReportId(null);
    }
  };

  const handleRunAutoTriage = async () => {
    if (runningTriage || typeof runAutomatedContentTriage !== 'function') return;
    setRunningTriage(true);
    try {
      const result = await runAutomatedContentTriage(50);
      toast.success(
        `Scanned ${result.scanned} posts · ${result.flagged} flagged · ${result.auto_approved} verified auto-stamped`
      );
      if (result.flagged > 0) {
        void loadReports();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Automated triage failed');
    } finally {
      setRunningTriage(false);
    }
  };

  const handleToggleSelectVideo = (id: string) => {
    setSelectedVideoIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleSelectAllVideos = () => {
    if (selectedVideoIds.size === pendingVideos.length) {
      setSelectedVideoIds(new Set());
    } else {
      setSelectedVideoIds(new Set(pendingVideos.map((v) => v.id)));
    }
  };

  const handleBulkApprove = async () => {
    if (!currentAdminId || selectedVideoIds.size === 0) return;
    try {
      const selected = [...selectedVideoIds];
      const nowMs = Date.now();
      const scheduledIds = new Set<string>();
      const privateIds = new Set<string>();
      for (const vid of pendingVideos) {
        if (!selectedVideoIds.has(vid.id)) continue;
        if (vid.visibility === 'private') privateIds.add(vid.id);
        if (vid.publish_at && Date.parse(vid.publish_at) > nowMs) scheduledIds.add(vid.id);
      }

      if (scheduledIds.size > 0 || privateIds.size > 0) {
        await bulkApproveVideos(selected, currentAdminId, { scheduledIds, privateIds });
      } else {
        await bulkApproveVideos(selected, currentAdminId);
      }
      toast.success(`Approved ${selectedVideoIds.size} videos`);
      setSelectedVideoIds(new Set());
      void loadVideos();
    } catch {
      toast.error('Failed to bulk approve videos');
    }
  };

  const handleBulkAssignCategory = async (category: string): Promise<boolean> => {
    if (selectedVideoIds.size === 0) return false;
    try {
      await bulkAssignCategory([...selectedVideoIds], category);
      toast.success(`Assigned category "${category}" to ${selectedVideoIds.size} videos`);
      setSelectedVideoIds(new Set());
      void loadVideos();
      return true;
    } catch {
      toast.error('Failed to assign category');
      return false;
    }
  };

  const handleBulkDelete = async () => {
    if (selectedVideoIds.size === 0) return;
    try {
      await bulkDeleteVideos([...selectedVideoIds], true);
      toast.success(`Removed ${selectedVideoIds.size} videos`);
      setSelectedVideoIds(new Set());
      void loadVideos();
    } catch {
      toast.error('Failed to delete videos');
    }
  };

  const handleUpdateCategory = async (videoId: string, category: string) => {
    const video = pendingVideos.find((v) => v.id === videoId);
    if (!video) return;
    try {
      await updateVideoCategoryAndTags(videoId, category, video.tags || []);
      setPendingVideos((prev) =>
        prev.map((v) => (v.id === videoId ? { ...v, category } : v))
      );
      toast.success(`Category updated to ${category}`);
    } catch {
      toast.error('Failed to update category');
    }
  };

  const handleAddTag = async (videoId: string, tagToAdd: string): Promise<boolean> => {
    const cleanTag = tagToAdd.replace(/^#/, '').trim().toLowerCase();
    if (!cleanTag) return false;
    const video = pendingVideos.find((v) => v.id === videoId);
    if (!video) return false;
    const currentTags = video.tags || [];
    if (currentTags.includes(cleanTag)) return false;
    const nextTags = [...currentTags, cleanTag];
    try {
      await updateVideoCategoryAndTags(videoId, video.category || 'Entertainment', nextTags);
      setPendingVideos((prev) =>
        prev.map((v) => (v.id === videoId ? { ...v, tags: nextTags } : v))
      );
      toast.success(`Tag #${cleanTag} added`);
      return true;
    } catch {
      toast.error('Failed to add tag');
      return false;
    }
  };

  const handleRemoveTag = async (videoId: string, tagToRemove: string) => {
    const video = pendingVideos.find((v) => v.id === videoId);
    if (!video) return;
    const nextTags = (video.tags || []).filter((t) => t !== tagToRemove);
    try {
      await updateVideoCategoryAndTags(videoId, video.category || 'Entertainment', nextTags);
      setPendingVideos((prev) =>
        prev.map((v) => (v.id === videoId ? { ...v, tags: nextTags } : v))
      );
      toast.success('Tag removed');
    } catch {
      toast.error('Failed to remove tag');
    }
  };

  const handleDeleteVideo = async (videoId: string) => {
    setProcessingVideoId(videoId);
    try {
      await deleteVideoAsAdmin(videoId, true);
      setPendingVideos((prev) => prev.filter((v) => v.id !== videoId));
      toast.success('Video removed by moderator');
    } catch {
      toast.error('Could not remove video');
    } finally {
      setProcessingVideoId(null);
    }
  };

  const handleApproveVideo = async (videoId: string) => {
    if (!currentAdminId) return;
    setProcessingVideoId(videoId);
    try {
      const target = pendingVideos.find((v) => v.id === videoId);
      const isFuture = Boolean(target?.publish_at && Date.parse(target.publish_at) > Date.now());
      const isPrivate = target?.visibility === 'private';

      if (isFuture || isPrivate) {
        await approveVideo(videoId, currentAdminId, {
          publishAt: target?.publish_at ?? null,
          visibility: target?.visibility ?? null,
        });
      } else {
        await approveVideo(videoId, currentAdminId);
      }
      setPendingVideos((prev) => prev.filter((v) => v.id !== videoId));
      toast.success(isFuture ? 'Scheduled video approved' : 'Video approved and published to feed');
    } catch {
      toast.error('Could not approve video');
    } finally {
      setProcessingVideoId(null);
    }
  };

  const handleRejectVideo = async (videoId: string, reason: string): Promise<boolean> => {
    if (!currentAdminId) return false;
    if (!reason.trim()) {
      toast.error('Please specify a rejection reason');
      return false;
    }
    setProcessingVideoId(videoId);
    try {
      await rejectVideo(videoId, reason, currentAdminId);
      setPendingVideos((prev) => prev.filter((v) => v.id !== videoId));
      toast('Video rejected');
      return true;
    } catch {
      toast.error('Could not reject video');
      return false;
    } finally {
      setProcessingVideoId(null);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    setDeletingCommentId(commentId);
    try {
      await deleteCommentAsAdmin(commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      toast.success('Comment deleted by admin');
    } catch {
      toast.error('Failed to delete comment');
    } finally {
      setDeletingCommentId(null);
    }
  };

  const handleBanUser = async (userId: string, reason: string): Promise<boolean> => {
    if (!reason.trim()) {
      toast.error('Please enter a reason for the ban');
      return false;
    }
    setProcessingUserId(userId);
    try {
      await banUser(userId, reason);
      setProfiles((prev) =>
        prev.map((p) => (p.id === userId ? { ...p, is_banned: true, ban_reason: reason } : p))
      );
      toast.success('User suspended from Pulse');
      return true;
    } catch {
      toast.error('Failed to suspend user');
      return false;
    } finally {
      setProcessingUserId(null);
    }
  };

  const handleUnbanUser = async (userId: string) => {
    setProcessingUserId(userId);
    try {
      await unbanUser(userId);
      setProfiles((prev) =>
        prev.map((p) => (p.id === userId ? { ...p, is_banned: false, ban_reason: null } : p))
      );
      toast.success('User suspension lifted');
    } catch {
      toast.error('Failed to unban user');
    } finally {
      setProcessingUserId(null);
    }
  };

  const handleToggleVerifyUser = async (userId: string, nextVerified: boolean) => {
    setProcessingUserId(userId);
    try {
      await setCreatorVerified(userId, nextVerified);
      setProfiles((prev) =>
        prev.map((p) => (p.id === userId ? { ...p, is_verified: nextVerified } : p))
      );
      toast.success(nextVerified ? 'Verified badge granted' : 'Verified badge removed');
    } catch {
      toast.error('Failed to update verified badge');
    } finally {
      setProcessingUserId(null);
    }
  };

  return {
    isAdmin,
    loadingRole,
    activeTab,
    handleTabChange,
    reports,
    loadingReports,
    processingReportId,
    runningTriage,
    loadReports,
    handleUpdateReportStatus,
    handleRunAutoTriage,
    // Videos
    pendingVideos,
    loadingVideos,
    videoStatusFilter,
    setVideoStatusFilter,
    videoCategoryFilter,
    setVideoCategoryFilter,
    videoSearchQuery,
    setVideoSearchQuery,
    selectedVideoIds,
    processingVideoId,
    loadVideos,
    handleToggleSelectVideo,
    handleToggleSelectAllVideos,
    handleBulkApprove,
    handleBulkAssignCategory,
    handleBulkDelete,
    handleUpdateCategory,
    handleAddTag,
    handleRemoveTag,
    handleDeleteVideo,
    handleApproveVideo,
    handleRejectVideo,
    // Comments
    comments,
    loadingComments,
    deletingCommentId,
    loadComments,
    handleDeleteComment,
    // Users
    profiles,
    loadingProfiles,
    userSearchQuery,
    setUserSearchQuery,
    processingUserId,
    loadProfiles,
    handleBanUser,
    handleUnbanUser,
    handleToggleVerifyUser,
    // Payouts
    payouts,
    loadingPayouts,
    payoutStatusFilter,
    setPayoutStatusFilter,
    processingPayoutId,
    loadPayouts,
    handleMarkPayoutProcessing,
    handleMarkPayoutPaid,
    handleRejectPayout,
  };
}
