// Legal vocabulary for the "/" menu: block types, clause library, templates, placeholders.
// Clause texts are generic starting points, not legal advice.

// ---------------------------------------------------------------- structure
// `keys` are extra search words for the "/" menu
export const STRUCTURE = [
  { type: 'heading_1', label: 'Article heading', desc: 'Numbered article: 1, 2, 3 …', ico: 'Art', keys: 'article part heading h1 chapter' },
  { type: 'numbered_list', label: 'Clause', desc: 'Auto-numbered clause: 1.1, 1.2 …', ico: '1.1', keys: 'clause numbered section provision' },
  { type: 'sub_clause', label: 'Sub-clause', desc: 'Lettered sub-clause: (a), (b) …', ico: '(a)', keys: 'sub-clause subclause lettered item' },
  { type: 'definition', label: 'Definition', desc: '"Term" means …', ico: '“ ”', keys: 'definition defined term means interpretation' },
  { type: 'recital', label: 'Recital', desc: 'WHEREAS … (A, B, C)', ico: 'A.', keys: 'recital whereas background preamble' },
  { type: 'paragraph', label: 'Paragraph', desc: 'Plain running text.', ico: '¶', keys: 'paragraph text plain body' },
  { type: 'heading_2', label: 'Section heading', desc: 'Un-numbered section title.', ico: 'H2', keys: 'section heading title h2' },
  { type: 'heading_3', label: 'Sub-heading', desc: 'Minor heading.', ico: 'H3', keys: 'sub-heading subheading h3' },
  { type: 'to_do', label: 'Condition / checklist', desc: 'Condition precedent or closing item.', ico: '☑', keys: 'condition precedent checklist todo task obligation closing' },
  { type: 'bulleted_list', label: 'List item', desc: 'Bulleted list.', ico: '•', keys: 'bullet list item' },
  { type: 'quote', label: 'Quoted extract', desc: 'Statute, judgment or contract extract.', ico: '❝', keys: 'quote extract statute section judgment citation' },
  { type: 'callout', label: 'Drafting note', desc: 'Internal note for the legal team.', ico: '✎', keys: 'drafting note comment internal callout memo' },
  { type: 'signature', label: 'Signature block', desc: 'Execution block for a party.', ico: '✍', keys: 'signature execution sign signed witness' },
  { type: 'divider', label: 'Section break', desc: 'Horizontal rule.', ico: '—', keys: 'divider break line separator' },
];

// ---------------------------------------------------------------- clause library
const clause = (label, keys, text, desc) => ({
  kind: 'clause', label, keys, desc, ico: '§', blocks: [['numbered_list', text]],
});

// templates below pick clauses by index, so add new clauses at the end
export const CLAUSES = [
  clause('Confidentiality', 'confidentiality confidential nda secrecy non-disclosure',
    'Each Party shall keep the Confidential Information of the other Party strictly confidential, use it solely for the Purpose and not disclose it to any third party without the prior written consent of the disclosing Party, save as required by law.'),
  clause('Term', 'term duration period commencement',
    'This Agreement shall commence on the Effective Date and shall remain in force for a period of [●] years, unless terminated earlier in accordance with its terms.'),
  clause('Termination', 'termination terminate breach notice exit',
    'Either Party may terminate this Agreement by giving [thirty (30)] days\' prior written notice to the other Party, or forthwith by written notice if the other Party commits a material breach which is not remedied within [fifteen (15)] days of receiving notice of such breach.'),
  clause('Payment terms', 'payment fees invoice consideration price',
    'The Client shall pay the Fees within [thirty (30)] days of receipt of a valid invoice. All amounts are exclusive of Goods and Services Tax (GST), which shall be payable in addition at the applicable rate.'),
  clause('Indemnity', 'indemnity indemnify hold harmless losses',
    'Each Party (the "Indemnifying Party") shall indemnify and hold harmless the other Party against all losses, damages, costs and expenses (including reasonable legal fees) arising out of any breach of this Agreement or any negligent act or wilful misconduct of the Indemnifying Party.'),
  clause('Limitation of liability', 'limitation liability cap damages consequential',
    'Neither Party shall be liable for any indirect, consequential or special loss. The aggregate liability of either Party under this Agreement shall not exceed the total Fees paid or payable in the [twelve (12)] months preceding the claim.'),
  clause('Force majeure', 'force majeure act of god pandemic',
    'Neither Party shall be liable for any delay or failure to perform caused by events beyond its reasonable control, including acts of God, epidemic, war, riot, governmental action or failure of public utilities, provided it promptly notifies the other Party and uses reasonable efforts to mitigate.'),
  clause('Governing law', 'governing law india applicable',
    'This Agreement shall be governed by and construed in accordance with the laws of India.'),
  clause('Dispute resolution (arbitration)', 'dispute arbitration arbitrator resolution conciliation',
    'Any dispute arising out of or in connection with this Agreement shall be referred to arbitration by a sole arbitrator appointed by mutual consent under the Arbitration and Conciliation Act, 1996. The seat of arbitration shall be [City] and the proceedings shall be conducted in English.'),
  clause('Jurisdiction', 'jurisdiction courts court exclusive',
    'Subject to the arbitration clause, the courts at [City] shall have exclusive jurisdiction over all matters arising out of this Agreement.'),
  clause('Notices', 'notices notice address email communication',
    'All notices under this Agreement shall be in writing and delivered by hand, registered post or e-mail to the addresses set out above (or as notified in writing), and shall be deemed received on delivery.'),
  clause('Intellectual property', 'intellectual property ip ownership copyright',
    'All intellectual property rights in the Deliverables shall vest in the Client upon payment in full. Each Party retains ownership of its pre-existing intellectual property.'),
  clause('Non-solicitation', 'non-solicitation solicit employees poaching',
    'During the term of this Agreement and for [twelve (12)] months thereafter, neither Party shall directly or indirectly solicit for employment any employee of the other Party who was involved in the performance of this Agreement.'),
  clause('Data protection', 'data protection privacy personal dpdp',
    'Each Party shall comply with the Digital Personal Data Protection Act, 2023 and all other applicable data protection laws in respect of any personal data processed under this Agreement.'),
  clause('Assignment', 'assignment assign transfer novation',
    'Neither Party may assign or transfer any of its rights or obligations under this Agreement without the prior written consent of the other Party.'),
  clause('Amendment', 'amendment variation modify change',
    'No amendment or variation of this Agreement shall be effective unless made in writing and signed by the authorised representatives of both Parties.'),
  clause('Severability', 'severability invalid unenforceable',
    'If any provision of this Agreement is held invalid or unenforceable, the remaining provisions shall continue in full force and effect.'),
  clause('Entire agreement', 'entire agreement whole prior understandings',
    'This Agreement constitutes the entire agreement between the Parties and supersedes all prior understandings, representations and agreements relating to its subject matter.'),
  clause('Counterparts', 'counterparts electronic execution',
    'This Agreement may be executed in counterparts, including by electronic signature in accordance with the Information Technology Act, 2000, each of which shall be an original and together shall constitute one instrument.'),
];

// ---------------------------------------------------------------- multi-block snippets ([type, text])
export const SNIPPETS = [
  { kind: 'snippet', label: 'Parties (preamble)', ico: '⚖', desc: 'This Agreement is made … BETWEEN …', keys: 'parties preamble between made agreement',
    blocks: [
      ['paragraph', 'THIS AGREEMENT is made on [DD Month YYYY] (the "Effective Date")'],
      ['heading_3', 'BETWEEN'],
      ['paragraph', '[Party A Name], a company incorporated under the Companies Act, 2013, having its registered office at [Address] (hereinafter "[Party A]", which expression shall include its successors and permitted assigns);'],
      ['heading_3', 'AND'],
      ['paragraph', '[Party B Name], having its registered office at [Address] (hereinafter "[Party B]", which expression shall include its successors and permitted assigns).'],
      ['paragraph', '[Party A] and [Party B] are individually referred to as a "Party" and collectively as the "Parties".'],
    ] },
  { kind: 'snippet', label: 'Recitals (WHEREAS)', ico: 'A.', desc: 'Background recitals.', keys: 'recitals whereas background',
    blocks: [
      ['recital', 'WHEREAS [Party A] is engaged in the business of [●];'],
      ['recital', 'WHEREAS [Party B] wishes to [●]; and'],
      ['recital', 'WHEREAS the Parties wish to record the terms on which [●].'],
      ['paragraph', 'NOW, THEREFORE, in consideration of the mutual covenants set out below, the Parties agree as follows:'],
    ] },
  { kind: 'snippet', label: 'Definitions article', ico: '“ ”', desc: 'Article with standard definitions.', keys: 'definitions interpretation article',
    blocks: [
      ['heading_1', 'Definitions and Interpretation'],
      ['definition', '"Agreement" means this agreement together with its schedules, as amended from time to time.'],
      ['definition', '"Confidential Information" means all non-public information disclosed by a Party, in any form, that is marked confidential or would reasonably be regarded as confidential.'],
      ['definition', '"Effective Date" means the date set out at the beginning of this Agreement.'],
      ['definition', '"Business Day" means a day other than a Saturday, Sunday or public holiday in [City].'],
    ] },
  { kind: 'snippet', label: 'Execution (signature blocks)', ico: '✍', desc: 'IN WITNESS WHEREOF + both signature blocks.', keys: 'execution signature witness whereof sign',
    blocks: [
      ['paragraph', 'IN WITNESS WHEREOF the Parties have executed this Agreement through their duly authorised representatives on the Effective Date.'],
      ['signature', 'For and on behalf of [Party A]\n\nSignature: ____________________\nName: [●]\nDesignation: [●]\nDate: [●]'],
      ['signature', 'For and on behalf of [Party B]\n\nSignature: ____________________\nName: [●]\nDesignation: [●]\nDate: [●]'],
    ] },
];

// ---------------------------------------------------------------- whole agreements
const preamble = SNIPPETS[0].blocks;
const execution = SNIPPETS[3].blocks;
export const TEMPLATES = [
  { kind: 'template', label: 'Mutual Non-Disclosure Agreement', ico: '📄', desc: 'Full NDA skeleton.', keys: 'nda non-disclosure confidentiality template agreement',
    title: 'Mutual Non-Disclosure Agreement',
    blocks: [
      ...preamble,
      ['recital', 'WHEREAS the Parties wish to explore a potential business relationship (the "Purpose") and, in doing so, may disclose Confidential Information to each other.'],
      ['paragraph', 'NOW, THEREFORE, the Parties agree as follows:'],
      ['heading_1', 'Definitions'],
      ['definition', '"Confidential Information" means all non-public business, technical and financial information disclosed by a Party, in any form, whether before or after the Effective Date.'],
      ['heading_1', 'Obligations of Confidentiality'],
      ['numbered_list', CLAUSES[0].blocks[0][1]],
      ['numbered_list', 'The obligations in this Article shall not apply to information which:'],
      ['sub_clause', 'is or becomes publicly available other than through a breach of this Agreement;'],
      ['sub_clause', 'was lawfully in the possession of the receiving Party before disclosure; or'],
      ['sub_clause', 'is required to be disclosed by law or by order of a court or regulator.'],
      ['heading_1', 'Term and Return of Information'],
      ['numbered_list', 'This Agreement shall remain in force for [two (2)] years from the Effective Date, and the obligations of confidentiality shall survive for [three (3)] years after its expiry.'],
      ['numbered_list', 'On request, the receiving Party shall promptly return or destroy all Confidential Information of the disclosing Party.'],
      ['heading_1', 'General'],
      ['numbered_list', CLAUSES[7].blocks[0][1]],
      ['numbered_list', CLAUSES[8].blocks[0][1]],
      ['numbered_list', CLAUSES[17].blocks[0][1]],
      ['divider', ''],
      ...execution,
    ] },
  { kind: 'template', label: 'Service Agreement', ico: '📄', desc: 'Services, fees, liability, termination.', keys: 'service agreement services msa template contract',
    title: 'Service Agreement',
    blocks: [
      ...preamble,
      ['recital', 'WHEREAS the Service Provider is engaged in the business of providing [describe services];'],
      ['recital', 'WHEREAS the Client wishes to engage the Service Provider to provide the Services on the terms of this Agreement.'],
      ['heading_1', 'Definitions'],
      ['definition', '"Services" means the services described in Schedule 1.'],
      ['definition', '"Fees" means the fees set out in Schedule 2.'],
      ['heading_1', 'Services'],
      ['numbered_list', 'The Service Provider shall provide the Services with reasonable skill, care and diligence and in accordance with applicable law.'],
      ['numbered_list', 'The Client shall provide such information and access as the Service Provider reasonably requires to perform the Services.'],
      ['heading_1', 'Fees and Payment'],
      ['numbered_list', CLAUSES[3].blocks[0][1]],
      ['heading_1', 'Liability'],
      ['numbered_list', CLAUSES[4].blocks[0][1]],
      ['numbered_list', CLAUSES[5].blocks[0][1]],
      ['heading_1', 'Term and Termination'],
      ['numbered_list', CLAUSES[1].blocks[0][1]],
      ['numbered_list', CLAUSES[2].blocks[0][1]],
      ['heading_1', 'General'],
      ['numbered_list', CLAUSES[6].blocks[0][1]],
      ['numbered_list', CLAUSES[7].blocks[0][1]],
      ['numbered_list', CLAUSES[8].blocks[0][1]],
      ['numbered_list', CLAUSES[10].blocks[0][1]],
      ['numbered_list', CLAUSES[17].blocks[0][1]],
      ['divider', ''],
      ...execution,
    ] },
];

// ---------------------------------------------------------------- inline placeholders
export const PLACEHOLDERS = [
  { kind: 'inline', label: 'Blank [●]', insert: '[●]', ico: '●', desc: 'Detail to be filled in.', keys: 'blank placeholder bullet dot fill' },
  { kind: 'inline', label: 'Party name', insert: '[Party Name]', ico: '👤', desc: '[Party Name]', keys: 'party name placeholder' },
  { kind: 'inline', label: 'Date', insert: '[DD Month YYYY]', ico: '📅', desc: '[DD Month YYYY]', keys: 'date placeholder day' },
  { kind: 'inline', label: 'Amount (INR)', insert: 'INR [●] (Indian Rupees [●] only)', ico: '₹', desc: 'INR [●] (Rupees … only)', keys: 'amount money inr rupees sum' },
  { kind: 'inline', label: 'Cross-reference', insert: 'Clause [●]', ico: '↪', desc: 'Clause [●]', keys: 'cross reference clause ref' },
];

export const SECTIONS = [
  ['Document structure', STRUCTURE.map((s) => ({ ...s, kind: 'block' }))],
  ['Standard clauses', CLAUSES],
  ['Insert sections', SNIPPETS],
  ['Agreement templates', TEMPLATES],
  ['Placeholders', PLACEHOLDERS],
];

export const TYPE_LABEL = Object.fromEntries(STRUCTURE.map((s) => [s.type, s.label]));
TYPE_LABEL.code = 'Plain text';

export const PLACEHOLDER = {
  paragraph: "Type '/' for clauses, definitions, templates…",
  heading_1: 'Article heading', heading_2: 'Section heading', heading_3: 'Sub-heading',
  numbered_list: 'Clause text', sub_clause: 'Sub-clause text', definition: '"Term" means …',
  recital: 'WHEREAS …', to_do: 'Condition / checklist item', bulleted_list: 'List item',
  quote: 'Quoted extract', callout: 'Drafting note (internal)', signature: 'For and on behalf of [Party]', code: 'Text',
};

// Legal numbering: Article 1 -> Clauses 1.1, 1.2 -> Sub-clauses (a), (b); Recitals A, B.

function toLetters(n) {
  let result = '';
  while (n > 0) {
    n--;
    result = String.fromCharCode(97 + (n % 26)) + result;
    n = Math.floor(n / 26);
  }
  return result;
}

export function numbering(blocks) {
  const labels = new Map();
  let article = 0;
  let clauseNo = 0;
  let subClause = 0;
  let recital = 0;

  for (const block of blocks) {
    switch (block.type) {
      case 'heading_1':
        article++;
        clauseNo = 0;
        subClause = 0;
        labels.set(block.id, `${article}.`);
        break;
      case 'numbered_list':
        clauseNo++;
        subClause = 0;
        labels.set(block.id, article ? `${article}.${clauseNo}` : `${clauseNo}.`);
        break;
      case 'sub_clause':
        subClause++;
        labels.set(block.id, `(${toLetters(subClause)})`);
        break;
      case 'recital':
        recital++;
        labels.set(block.id, `${toLetters(recital).toUpperCase()}.`);
        break;
      default:
        break;
    }
  }
  return labels;
}
