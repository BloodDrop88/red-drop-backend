import * as statsService from '../services/statsService.js';

export async function adminStats(req, res) {
    res.json(await statsService.adminStats(req.user.id));
}
