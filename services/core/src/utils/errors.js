export class AppError extends Error {
    constructor(status, code, message, details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

// A 400 for one form field that passed validation but failed a rule (for example an unknown hospital),
// in the same shape as zod errors so the frontend shows it next to that field.
export function fieldError(field, message) {
    const err = new AppError(400, 'INVALID_INPUT', 'Some fields are invalid.');
    err.fields = { [field]: [message] };
    return err;
}
