import { html } from 'lit';
import './ag-airplay-access-dialog.js';

export default {
    title: 'Molecules/AirPlayAccessDialog',
    component: 'ag-airplay-access-dialog',
    parameters: {
        docs: {
            description: {
                component:
                    'What an AirPlay speaker asks for before anything plays there. An Apple TV '
                    + 'shows a code as the dialog opens (POST /airplay-renderer/{id}/pairing), '
                    + 'which is typed here once; a receiver with a password set on it is given '
                    + 'that password. The box keeps either. The parent opens it (`show`) and '
                    + 'closes it on `access-close` and `access-granted`. Without a backend the '
                    + 'code story shows the failure a box would give.',
            },
        },
    },
};

/**
 * @param {object} speaker - The speaker, as GET /player/outputs lists it.
 * @param {object} [state] - The dialog's own state, when a story needs one.
 */
const dialog = (speaker, state = {}) => html`
    <ag-airplay-access-dialog
        .speaker=${speaker}
        ?show=${true}
        ._error=${state.error ?? ''}
        @access-granted=${(e) => console.log('access-granted', e.detail)}
        @access-close=${() => console.log('access-close')}>
    </ag-airplay-access-dialog>
`;

/** An Apple TV: it is asked to show a code, then the code is typed. */
export const Code = {
    render: () => dialog({ id: 'D2C23D4888AD', friendly_name: 'Living room TV', access: 'pin' }),
};

/** A receiver with a password set on it. */
export const Password = {
    render: () => dialog({ id: 'B827EB000001', friendly_name: 'Kitchen', access: 'password' }),
};
