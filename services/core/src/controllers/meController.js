import * as usersService from '../services/usersService.js';

export async function getMe(req, res) {
    res.json(await usersService.getMe(req.user.id));
}
