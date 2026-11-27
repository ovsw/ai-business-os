import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basecampBlocks, inlineFiles, swapFiles } from '../scripts/basecamp/basecampText.js'

/* Basecamp's rich text as the editor's nodes — built directly, so nothing
   Basecamp's writers typed is read as Markdown on the way. */
test('words, line breaks and marks come as they were, and no asterisk turns into italics', () => {
  const nodes = basecampBlocks(
    '<div>Say <strong>this</strong>, <em>not</em> *that*<br># not a heading</div><p><del>gone</del> <a href="https://x.test/a">link</a></p>',
  )
  assert.deepEqual(nodes, [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Say ' },
        { type: 'text', text: 'this', marks: [{ type: 'bold' }] },
        { type: 'text', text: ', ' },
        { type: 'text', text: 'not', marks: [{ type: 'italic' }] },
        { type: 'text', text: ' *that*' },
        { type: 'hardBreak' },
        { type: 'text', text: '# not a heading' },
      ],
    },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'gone', marks: [{ type: 'strike' }] },
        { type: 'text', text: ' ' },
        { type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'https://x.test/a' } }] },
      ],
    },
  ])
})

test('a javascript: link keeps its words and loses the link', () => {
  assert.deepEqual(basecampBlocks('<p><a href="javascript:alert(1)">click</a></p>'), [
    { type: 'paragraph', content: [{ type: 'text', text: 'click' }] },
  ])
})

test('headings, nested lists, quotes, code and tables are blocks of their own', () => {
  const nodes = basecampBlocks(
    '<h1>Title</h1><ul><li>one<ul><li>two</li></ul></li></ul><ol><li>first</li></ol><blockquote>said</blockquote>' +
      '<pre>a  *b*\n  c</pre><hr><figure><table><tbody><tr><th>k</th><td><p>v | w</p></td></tr></tbody></table></figure>',
  )
  assert.deepEqual(
    nodes.map((n) => n.type),
    ['heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock', 'horizontalRule', 'table'],
  )
  assert.deepEqual(nodes[1], {
    type: 'bulletList',
    content: [
      {
        type: 'listItem',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'one' }] },
          {
            type: 'bulletList',
            content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] }],
          },
        ],
      },
    ],
  })
  assert.equal(nodes[4]!.content![0]!.text, 'a  *b*\n  c')
  assert.deepEqual(nodes[6], {
    type: 'table',
    content: [
      {
        type: 'tableRow',
        content: [
          { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'k' }] }] },
          { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'v | w' }] }] },
        ],
      },
    ],
  })
})

test('a mention is the name, an embed is its link, and a > inside a quoted attribute does not end the tag', () => {
  const mention =
    '<p>Hi <bc-attachment content-type="application/vnd.basecamp.mention" content=\'<bc-mention>James</bc-mention>\'>' +
    '<figure><img alt="James Vercellino" src="https://x.test/a.png"><figcaption>\n  James\n</figcaption></figure></bc-attachment> !</p>'
  assert.deepEqual(basecampBlocks(mention), [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Hi ' },
        { type: 'text', text: '@James' },
        { type: 'text', text: ' !' },
      ],
    },
  ])
  const embed =
    '<bc-attachment content-type="embed/youtube-video" url="https://i.ytimg.com/vi/x/hq.jpg" filename="Add a caption..."><figure>' +
    '<iframe src="https://www.youtube.com/embed/x"></iframe></figure></bc-attachment>'
  assert.deepEqual(basecampBlocks(embed), [
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'https://www.youtube.com/embed/x',
          marks: [{ type: 'link', attrs: { href: 'https://www.youtube.com/embed/x' } }],
        },
      ],
    },
  ])
})

test('a file in the text is an attachment still in Basecamp until it is swapped', () => {
  const nodes = basecampBlocks(
    '<div>See<bc-attachment content-type="image/png" href="https://storage.3.basecamp.com/1/blobs/a/download/shot.png" filename="shot.png" filesize="1234" caption="The shot"><figure><img src="x"></figure></bc-attachment>after</div>',
  )
  assert.deepEqual(
    nodes.map((n) => n.type),
    ['paragraph', 'attachment', 'paragraph'],
  )
  const files = inlineFiles(nodes)
  assert.deepEqual(files, [
    {
      href: 'https://storage.3.basecamp.com/1/blobs/a/download/shot.png',
      filename: 'shot.png',
      contentType: 'image/png',
      size: 1234,
      caption: 'The shot',
    },
  ])
  const swapped = swapFiles(nodes, (f) => ({ type: 'attachment', attrs: { fileId: 'f1', name: f.filename } }))
  assert.deepEqual(swapped[1], { type: 'attachment', attrs: { fileId: 'f1', name: 'shot.png' } })
  assert.deepEqual(inlineFiles(swapped), [])
})

test('nothing, or only markup, is no blocks', () => {
  assert.deepEqual(basecampBlocks(''), [])
  assert.deepEqual(basecampBlocks(null), [])
  assert.deepEqual(basecampBlocks('<div><br></div><p>  </p>'), [])
})

test('a file inside a heading is kept, after the heading', () => {
  const nodes = basecampBlocks(
    '<h1>Logo<bc-attachment content-type="image/png" href="https://storage.3.basecamp.com/1/blobs/a/download/l.png" filename="l.png"></bc-attachment></h1>',
  )
  assert.deepEqual(
    nodes.map((n) => n.type),
    ['heading', 'attachment'],
  )
})
