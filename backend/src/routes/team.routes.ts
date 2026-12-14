import { Router } from 'express';
import { teamController } from '../controllers/team.controller.js';
import { groupController } from '../controllers/group.controller.js';
import { postController } from '../controllers/post.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';

const router = Router();

router.use(requireAuth);

router.get('/', teamController.getTeams);
router.post('/', teamController.createTeam);
router.get('/:teamId', teamController.getTeam);
router.put('/:teamId', teamController.updateTeam);
router.delete('/:teamId', teamController.deleteTeam);
router.patch('/:teamId/promo', teamController.updatePromo);
router.get('/:teamId/snippets', teamController.getSnippets);
router.post('/:teamId/snippets', teamController.createSnippet);
router.put('/:teamId/snippets/:snippetId', teamController.updateSnippet);
router.delete('/:teamId/snippets/:snippetId', teamController.deleteSnippet);

router.patch('/:teamId/promo-image', teamController.updatePromoImage);
router.get('/:teamId/images', teamController.getImages);
router.post('/:teamId/images', teamController.createImage);
router.delete('/:teamId/images/:imageId', teamController.deleteImage);

router.get('/:teamId/members', teamController.getMembers);
router.post('/:teamId/members', teamController.addMember);
router.patch('/:teamId/members/:memberId', teamController.updateMemberRole);
router.delete('/:teamId/members/:memberId', teamController.removeMember);

router.get('/:teamId/groups', groupController.getTeamGroups);
router.post('/:teamId/groups', groupController.createGroup);

router.get('/:teamId/posts/today', postController.getTodayPosts);
router.get('/:teamId/posts/range', postController.getPostedGroupsByDateRange);
router.get('/:teamId/posts/counts', postController.getPostCounts);
router.post('/:teamId/posts', postController.logPost);
router.delete('/:teamId/posts', postController.resetTeamPosts);

export default router;
