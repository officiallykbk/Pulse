import { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle,
  Film,
  Flag,
  Loader2,
  MessageSquare,
  Shield,
  Users,
  Wallet,
} from 'lucide-react';
import { isAutoTriageEnabled, isMonetizationEnabled } from '@/config/features';
import { AdminBulkCategoryModal } from './admin/AdminBulkCategoryModal';
import { AdminCommentsTab } from './admin/AdminCommentsTab';
import { AdminPayoutsTab } from './admin/AdminPayoutsTab';
import { AdminUsersTab } from './admin/AdminUsersTab';
import { AdminVideoCard } from './admin/AdminVideoCard';
import { AdminVideoFiltersBar } from './admin/AdminVideoFiltersBar';
import { AdminReportsTab } from './admin/AdminReportsTab';
import { useAdminModeration } from './admin/useAdminModeration';

interface AdminDashboardProps {
  onBack: () => void;
}

/** Admin moderation console orchestrating video, comment, and user moderation tabs. */
export function AdminDashboard({ onBack }: AdminDashboardProps) {
  const [bulkCategoryTarget, setBulkCategoryTarget] = useState<string>('Entertainment');
  const [showBulkCategoryModal, setShowBulkCategoryModal] = useState(false);

  const {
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
    comments,
    loadingComments,
    deletingCommentId,
    loadComments,
    handleDeleteComment,
    profiles,
    loadingProfiles,
    userSearchQuery,
    setUserSearchQuery,
    processingUserId,
    loadProfiles,
    handleBanUser,
    handleUnbanUser,
    handleToggleVerifyUser,
    payouts,
    loadingPayouts,
    payoutStatusFilter,
    setPayoutStatusFilter,
    processingPayoutId,
    loadPayouts,
    handleMarkPayoutProcessing,
    handleMarkPayoutPaid,
    handleRejectPayout,
  } = useAdminModeration();

  if (loadingRole) {
    return (
      <div className="flex h-full items-center justify-center bg-black text-white">
        <Loader2 className="h-6 w-6 animate-spin text-accent" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="flex h-full flex-col items-center justify-center overflow-y-auto overscroll-y-contain bg-black px-6 text-center text-white">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-error/15 text-error">
          <Shield className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-bold">Access Restricted</h1>
        <p className="mt-2 max-w-xs text-xs text-white/50">
          Administrator credentials are required to view the Pulse moderation console.
        </p>
        <button
          onClick={onBack}
          className="mt-6 flex items-center gap-2 rounded-full bg-surface-raised px-5 py-2.5 text-xs font-semibold text-white hover:bg-surface-elevated"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Settings
        </button>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pt-6 pb-24 text-white">
      {/* Top Header */}
      <div className="mx-auto max-w-xl">
        <div className="mb-4 flex items-center justify-between">
          <button
            onClick={onBack}
            className="flex items-center gap-2 text-xs font-medium text-white/60 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
          <div className="flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1 text-xs font-semibold text-accent">
            <Shield className="h-3.5 w-3.5" />
            Admin Moderation
          </div>
        </div>

        <h1 className="text-2xl font-bold tracking-tight">Admin Console</h1>
        <p className="mt-1 text-xs text-white/50">
          Review uploads, delete abusive comments, and enforce community standards.
        </p>

        {/* Tab Navigation */}
        <div className={`mt-6 grid ${isMonetizationEnabled() ? 'grid-cols-5' : 'grid-cols-4'} gap-0.5 rounded-xl bg-surface-raised p-1`}>
          <button
            onClick={() => handleTabChange('reports')}
            className={`flex items-center justify-center gap-1 rounded-lg px-1 py-2.5 text-[10px] font-semibold transition-all sm:text-[11px] ${
              activeTab === 'reports' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
            }`}
          >
            <Flag className="h-3.5 w-3.5 shrink-0" />
            Reports
            {reports.filter((report) => report.status === 'open').length > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-white/20 px-1 text-[9px]">
                {reports.filter((report) => report.status === 'open').length}
              </span>
            )}
          </button>

          <button
            onClick={() => handleTabChange('videos')}
            className={`flex items-center justify-center gap-1 rounded-lg px-1 py-2.5 text-[10px] font-semibold transition-all sm:text-[11px] ${
              activeTab === 'videos' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
            }`}
          >
            <Film className="h-3.5 w-3.5 shrink-0" />
            Approvals
            {pendingVideos.length > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-white/20 px-1 text-[10px]">
                {pendingVideos.length}
              </span>
            )}
          </button>

          <button
            onClick={() => handleTabChange('comments')}
            className={`flex items-center justify-center gap-1 rounded-lg px-1 py-2.5 text-[10px] font-semibold transition-all sm:text-[11px] ${
              activeTab === 'comments' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5 shrink-0" />
            Comments
          </button>

          <button
            onClick={() => handleTabChange('users')}
            className={`flex items-center justify-center gap-1 rounded-lg px-1 py-2.5 text-[10px] font-semibold transition-all sm:text-[11px] ${
              activeTab === 'users' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
            }`}
          >
            <Users className="h-3.5 w-3.5 shrink-0" />
            Users
          </button>

          {isMonetizationEnabled() && (
            <button
              onClick={() => handleTabChange('payouts')}
              className={`flex items-center justify-center gap-1 rounded-lg px-1 py-2.5 text-[10px] font-semibold transition-all sm:text-[11px] ${
                activeTab === 'payouts' ? 'bg-accent text-white shadow-sm' : 'text-white/60 hover:text-white'
              }`}
            >
              <Wallet className="h-3.5 w-3.5 shrink-0" />
              Payouts
              {payouts.filter((p) => p.status === 'pending' || p.status === 'processing').length > 0 && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-white/20 px-1 text-[9px]">
                  {payouts.filter((p) => p.status === 'pending' || p.status === 'processing').length}
                </span>
              )}
            </button>
          )}
        </div>

        {activeTab === 'reports' && (
          <AdminReportsTab
            reports={reports}
            loading={loadingReports}
            processingId={processingReportId}
            runningTriage={runningTriage}
            onRunAutoTriage={isAutoTriageEnabled() ? () => void handleRunAutoTriage() : undefined}
            onRefresh={() => void loadReports()}
            onResolve={(report) => void handleUpdateReportStatus(report, 'reviewed')}
            onDismiss={(report) => void handleUpdateReportStatus(report, 'dismissed')}
          />
        )}

        {/* Video Approvals & Content Management Tab */}
        {activeTab === 'videos' && (
          <div className="mt-6 space-y-4">
            <AdminVideoFiltersBar
              videoCount={pendingVideos.length}
              selectedCount={selectedVideoIds.size}
              loading={loadingVideos}
              searchQuery={videoSearchQuery}
              statusFilter={videoStatusFilter}
              categoryFilter={videoCategoryFilter}
              onRefresh={() => void loadVideos()}
              onSearchChange={(val) => {
                setVideoSearchQuery(val);
                void loadVideos(videoStatusFilter, videoCategoryFilter, val);
              }}
              onStatusChange={(val) => {
                setVideoStatusFilter(val);
                void loadVideos(val, videoCategoryFilter, videoSearchQuery);
              }}
              onCategoryChange={(val) => {
                setVideoCategoryFilter(val);
                void loadVideos(videoStatusFilter, val, videoSearchQuery);
              }}
              onToggleSelectAll={handleToggleSelectAllVideos}
              onBulkApprove={() => void handleBulkApprove()}
              onOpenBulkCategory={() => setShowBulkCategoryModal(true)}
              onBulkDelete={() => void handleBulkDelete()}
            />

            {loadingVideos ? (
              <div className="flex h-32 items-center justify-center rounded-2xl bg-surface-raised">
                <Loader2 className="h-5 w-5 animate-spin text-white/40" />
              </div>
            ) : pendingVideos.length === 0 ? (
              <div className="rounded-2xl border border-white/5 bg-surface-raised p-8 text-center">
                <CheckCircle className="mx-auto h-8 w-8 text-success/60" />
                <p className="mt-2 text-sm font-semibold text-white">All Caught Up!</p>
                <p className="mt-1 text-xs text-white/40">No videos matching the selected criteria.</p>
              </div>
            ) : (
              pendingVideos.map((video) => (
                <AdminVideoCard
                  key={video.id}
                  video={video}
                  isSelected={selectedVideoIds.has(video.id)}
                  isProcessing={processingVideoId === video.id}
                  onToggleSelect={handleToggleSelectVideo}
                  onUpdateCategory={(id, cat) => void handleUpdateCategory(id, cat)}
                  onAddTag={handleAddTag}
                  onRemoveTag={(id, tag) => void handleRemoveTag(id, tag)}
                  onApprove={(id) => void handleApproveVideo(id)}
                  onReject={handleRejectVideo}
                  onDelete={(id) => void handleDeleteVideo(id)}
                />
              ))
            )}

            {showBulkCategoryModal && (
              <AdminBulkCategoryModal
                selectedCount={selectedVideoIds.size}
                targetCategory={bulkCategoryTarget}
                onTargetCategoryChange={setBulkCategoryTarget}
                onCancel={() => setShowBulkCategoryModal(false)}
                onConfirm={async (cat) => {
                  const ok = await handleBulkAssignCategory(cat);
                  if (ok) setShowBulkCategoryModal(false);
                }}
              />
            )}
          </div>
        )}

        {activeTab === 'comments' && (
          <AdminCommentsTab
            comments={comments}
            loading={loadingComments}
            deletingCommentId={deletingCommentId}
            onRefresh={() => void loadComments()}
            onDeleteComment={(id) => void handleDeleteComment(id)}
          />
        )}

        {activeTab === 'users' && (
          <AdminUsersTab
            profiles={profiles}
            loading={loadingProfiles}
            searchQuery={userSearchQuery}
            processingUserId={processingUserId}
            onSearchChange={(val) => {
              setUserSearchQuery(val);
              void loadProfiles(val);
            }}
            onBanUser={handleBanUser}
            onUnbanUser={(id) => void handleUnbanUser(id)}
            onToggleVerifyUser={(id, next) => void handleToggleVerifyUser(id, next)}
          />
        )}

        {activeTab === 'payouts' && (
          <AdminPayoutsTab
            payouts={payouts}
            loading={loadingPayouts}
            statusFilter={payoutStatusFilter}
            processingId={processingPayoutId}
            onStatusFilterChange={(status) => {
              setPayoutStatusFilter(status);
              void loadPayouts(status);
            }}
            onRefresh={() => void loadPayouts()}
            onMarkProcessing={(id) => void handleMarkPayoutProcessing(id)}
            onMarkPaid={handleMarkPayoutPaid}
            onReject={handleRejectPayout}
          />
        )}
      </div>
    </div>
  );
}
