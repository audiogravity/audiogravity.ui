import { html } from 'lit';
import './ag-user-card.js';

export default {
    title: 'Molecules/UserCard',
    component: 'ag-user-card',
    argTypes: {
        isMe: { control: 'boolean' },
        isActive: { control: 'boolean' }
    },
};

/** As GET /auth/users sends one. */
const userMock = {
    username: 'admin',
    role: 'admin',
    last_login: '2026-03-03T14:20:00+00:00',
    persistent_auth: true,
    enabled: true
};

const Template = (args) => html`
  <div style="padding: 20px; max-width: 350px;">
    <ag-user-card 
        .user="${args.user}"
        ?is-me="${args.isMe}"
        ?is-active="${args.isActive}">
    </ag-user-card>
  </div>
`;

export const Administrator = Template.bind({});
Administrator.args = {
    user: userMock,
    isMe: true,
    isActive: true
};

export const Guest = Template.bind({});
Guest.args = {
    user: { ...userMock, username: 'visitor', role: 'guest', last_login: null },
    isMe: false,
    isActive: false
};
