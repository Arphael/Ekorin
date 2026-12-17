import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { getSchedule, getStudent, type Schedule, type Student } from '../api';
import { ScheduleSummary } from '../components/ScheduleSummary';
import { WeekGrid } from '../components/WeekGrid';
import { credits } from '../conflicts';
import { useWizard } from '../state';

export function SavedScheduleView() {
  const { id = '' } = useParams();
  const { subjects, reset } = useWizard();
  const [data, setData] = useState<{ schedule: Schedule; student: Student } | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(reset, [reset]); // the draft is saved; start clean next time

  useEffect(() => {
    let live = true;
    getSchedule(id)
      .then(async (schedule) => ({ schedule, student: await getStudent(schedule.studentId) }))
      .then((d) => { if (live) setData(d); }, () => { if (live) setMissing(true); });
    return () => { live = false; };
  }, [id]);

  return (
    <main className="page" data-testid="saved-schedule">
      <h1>Saved schedule</h1>
      {missing && <p role="alert">This schedule does not exist.</p>}
      {data && (
        <>
          <p className="counter">{data.schedule.choices.length} subjects · {credits(subjects, data.schedule.choices)} credits</p>
          <ScheduleSummary subjects={subjects} choices={data.schedule.choices} student={data.student} />
          <WeekGrid subjects={subjects} choices={data.schedule.choices} />
        </>
      )}
      <Link to="/build" className="link">Build another schedule</Link>
    </main>
  );
}
