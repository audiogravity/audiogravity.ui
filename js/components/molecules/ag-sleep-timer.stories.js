import './ag-sleep-timer.js';

export default {
    title: 'Molecules/AgSleepTimer',
    tags: ['autodocs'],
    argTypes: {
        sleepEnd: { control: 'number' },
    },
};

const Template = ({ sleepEnd }) => {
    const el = document.createElement('ag-sleep-timer');
    el.sleepEnd = sleepEnd ?? null;
    el.addEventListener('sleep-set',    (e) => console.log('sleep-set',    e.detail));
    el.addEventListener('sleep-cancel', ()  => console.log('sleep-cancel'));
    return el;
};

export const Idle = Template.bind({});
Idle.args = { sleepEnd: null };

export const Counting = Template.bind({});
Counting.args = { sleepEnd: Date.now() + 15 * 60 * 1000 };
