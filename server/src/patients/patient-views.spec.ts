import { PatientViewsService } from './patient-views.service';

// ⚕️ Opening a patient reads the record from several parts of the screen at once.
// The database cannot be made to answer them together on demand (over HTTP the
// test passed with the guard taken out), so it is stood in for here.
const make = () => {
  const patientViewLog = {
    findFirst: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({}),
  };
  return {
    patientViewLog,
    views: new PatientViewsService({ patientViewLog } as never),
  };
};
const person = (id: string) => ({ id, name: id, displayName: null });

describe('PatientViewsService.record', () => {
  it('writes one line for reads that arrive together', async () => {
    const { views, patientViewLog } = make();
    await Promise.all(
      [1, 2, 3].map(() => views.record('d1', person('u1'), 'p1')),
    );
    expect(patientViewLog.create).toHaveBeenCalledTimes(1);
  });

  it('but one each for two people, two patients and two practices', async () => {
    const { views, patientViewLog } = make();
    await Promise.all([
      views.record('d1', person('u1'), 'p1'),
      views.record('d1', person('u2'), 'p1'),
      views.record('d1', person('u1'), 'p2'),
      views.record('d2', person('u1'), 'p1'),
    ]);
    expect(patientViewLog.create).toHaveBeenCalledTimes(4);
  });

  it('a write that failed does not stop the next one', async () => {
    const { views, patientViewLog } = make();
    jest.spyOn(views['log'], 'error').mockImplementation(() => undefined);
    patientViewLog.create.mockRejectedValueOnce(new Error('no table'));
    await views.record('d1', person('u1'), 'p1');
    await views.record('d1', person('u1'), 'p1');
    expect(patientViewLog.create).toHaveBeenCalledTimes(2);
  });
});
