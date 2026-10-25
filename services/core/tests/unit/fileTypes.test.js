import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectDocumentType } from '../../src/utils/fileTypes.js';

test('real jpg, png and pdf files are recognized by their first bytes', () => {
    assert.deepEqual(detectDocumentType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), { mime: 'image/jpeg', format: 'jpg' });
    assert.deepEqual(detectDocumentType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), {
        mime: 'image/png',
        format: 'png',
    });
    assert.deepEqual(detectDocumentType(Buffer.from('%PDF-1.7\n...')), { mime: 'application/pdf', format: 'pdf' });
});

test('other files are refused, whatever their name says', () => {
    assert.equal(detectDocumentType(Buffer.from('MZ\x90\x00 an exe renamed to slip.pdf')), null);
    assert.equal(detectDocumentType(Buffer.from('GIF89a')), null);
    assert.equal(detectDocumentType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
    assert.equal(detectDocumentType(Buffer.alloc(0)), null);
});
