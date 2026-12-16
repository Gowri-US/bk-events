import { invitationPage } from './invitations.module.js';

describe('invitationPage', () => {
  it('text typed by the host can never become markup or script', () => {
    const html = invitationPage({ template: 'rose', title: '</script><img src=x onerror=alert(1)>"', hosts: '', message: '', venue: '', date: 'd', time: 't' }, 'n0nce');
    expect(html).not.toContain('<img');
    expect(html.match(/<\/script>/g)).toHaveLength(2);
  });

  it('unknown link shows a plain message', () => {
    expect(invitationPage(null, 'n')).toContain('Invitation not found');
  });
});
